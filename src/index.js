// ══════════════════════════════════════════════
// hide — Anthropic API 代理 Worker
//
// 給 ailifelab.co 的 career-quiz / 其他 AI 工具用，
// 把 ANTHROPIC_KEY 藏在 server side、做 origin / IP / model 限額。
// ══════════════════════════════════════════════

// ── 設定 ──
const DAILY_LIMIT = 400;                  // 全站每日總上限
const PER_IP_LIMIT = 50;                  // 單一 IP 每日上限（一次測驗會打多次 API）

// 嚴格比對白名單（不用 startsWith，避免 ailifelab.co.evil.com 攻擊）
const ALLOWED_ORIGINS = new Set([
  'https://ailifelab.co',
  'https://www.ailifelab.co',
  'http://localhost:4321',                // Astro dev server 預設 port
  'http://localhost:3000',                // 一般 dev
]);

// 只允許這些 model（防被改用 Opus 燒錢）
const ALLOWED_MODELS = new Set([
  'claude-sonnet-4-6',
  'claude-haiku-4-5',
  'claude-haiku-4-5-20251001',
]);

const MAX_TOKENS_CAP = 4096;              // 強制 cap max_tokens

// ══════════════════════════════════════════════
// Worker
// ══════════════════════════════════════════════
export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const isAllowed = ALLOWED_ORIGINS.has(origin);

    const corsHeaders = {
      'Access-Control-Allow-Origin': isAllowed ? origin : '',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Vary': 'Origin',
    };

    // ── CORS preflight ──
    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: corsHeaders });
    }

    // ── 只允許 POST ──
    if (request.method !== 'POST') {
      return new Response('Method Not Allowed', {
        status: 405,
        headers: corsHeaders,
      });
    }

    // ── Origin 不在白名單就擋 ──
    if (!isAllowed) {
      return new Response(JSON.stringify({ error: 'origin not allowed' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json', ...corsHeaders },
      });
    }

    // ── Per-IP rate limit（防單一攻擊者燒光額度）──
    const ip = request.headers.get('cf-connecting-ip') || 'unknown';
    const today = new Date().toISOString().slice(0, 10);
    const ipKey = `ip_${ip}_${today}`;
    const ipCount = parseInt(await env.RATE_KV.get(ipKey) || '0');

    if (ipCount >= PER_IP_LIMIT) {
      return new Response(JSON.stringify({
        error: '單一 IP 每日上限已達，明天再試',
      }), {
        status: 429,
        headers: { 'Content-Type': 'application/json', ...corsHeaders },
      });
    }

    // ── 全站每日總額 ──
    const globalKey = `global_${today}`;
    const globalCount = parseInt(await env.RATE_KV.get(globalKey) || '0');

    if (globalCount >= DAILY_LIMIT) {
      return new Response(JSON.stringify({
        error: '今日全站額度已用完，請明天再試',
      }), {
        status: 429,
        headers: { 'Content-Type': 'application/json', ...corsHeaders },
      });
    }

    // ── 解析並驗證請求 body ──
    let payload;
    try {
      payload = await request.json();
    } catch {
      return new Response(JSON.stringify({ error: 'invalid JSON' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json', ...corsHeaders },
      });
    }

    // 只允許白名單 model
    if (!ALLOWED_MODELS.has(payload.model)) {
      return new Response(JSON.stringify({
        error: `model not allowed (allowed: ${[...ALLOWED_MODELS].join(', ')})`,
      }), {
        status: 400,
        headers: { 'Content-Type': 'application/json', ...corsHeaders },
      });
    }

    // 強制 cap max_tokens
    if (typeof payload.max_tokens === 'number' && payload.max_tokens > MAX_TOKENS_CAP) {
      payload.max_tokens = MAX_TOKENS_CAP;
    }

    // ── 打 Anthropic API ──
    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': env.ANTHROPIC_KEY,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify(payload),
    });

    const data = await response.text();

    // ── 只有成功才計數（兩個 counter 同步加）──
    if (response.status === 200) {
      await env.RATE_KV.put(ipKey, String(ipCount + 1), { expirationTtl: 86400 });
      await env.RATE_KV.put(globalKey, String(globalCount + 1), { expirationTtl: 86400 });
    }

    return new Response(data, {
      status: response.status,
      headers: { 'Content-Type': 'application/json', ...corsHeaders },
    });
  },
};
