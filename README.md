# hide-worker

Anthropic API 代理 Worker，給 [ailifelab.co](https://ailifelab.co) 的 career-quiz 與其他 AI 工具使用。藏 `ANTHROPIC_KEY`、做 origin / per-IP / 全站 rate limit、限制可用 model。

部署在 `https://hide.press-093.workers.dev/`。

## 防護機制

| 層 | 設定 |
|---|---|
| Origin 白名單 | `ailifelab.co`、`www.ailifelab.co`、`localhost:4321/3000` — **嚴格比對**，不是 startsWith |
| Per-IP 限額 | 50 次/日 |
| 全站總額 | 400 次/日 |
| Model 白名單 | `claude-sonnet-4-6`、`claude-haiku-4-5`、`claude-haiku-4-5-20251001`（不允許 Opus）|
| `max_tokens` 上限 | 4096 |
| HTTP method | 只允許 POST + OPTIONS |

## 部署

第一次：

```bash
npm install                                 # 裝 wrangler
npx wrangler login                          # 連 Cloudflare 帳號
npx wrangler kv:namespace list              # 找 RATE_KV 的 id，填進 wrangler.toml
npx wrangler secret put ANTHROPIC_KEY       # 設 API key（之前在後台設的還在）
npx wrangler deploy
```

之後：

```bash
npx wrangler deploy                         # 修完 src/index.js 後一行部署
npx wrangler tail                           # 即時看 log
```

## 修改 origin 白名單

直接改 `src/index.js` 的 `ALLOWED_ORIGINS` set，重新 deploy。

## 修改 model 白名單

改 `src/index.js` 的 `ALLOWED_MODELS` set。

## 驗證 deploy 是否成功

```bash
# 應該被擋（startsWith 攻擊）
curl -X POST -H "Origin: https://ailifelab.co.evil.com" \
  https://hide.press-093.workers.dev/ -i | head -3

# 應該過（合法 origin + 合法 model）
curl -X POST -H "Origin: https://ailifelab.co" \
  -H "Content-Type: application/json" \
  -d '{"model":"claude-haiku-4-5","max_tokens":50,"messages":[{"role":"user","content":"hi"}]}' \
  https://hide.press-093.workers.dev/ -i | head -3

# 應該被擋（Opus 不在白名單）
curl -X POST -H "Origin: https://ailifelab.co" \
  -H "Content-Type: application/json" \
  -d '{"model":"claude-opus-4-7","max_tokens":50,"messages":[{"role":"user","content":"hi"}]}' \
  https://hide.press-093.workers.dev/ -i | head -5
```

## 維運注意

- **每月查一次** Cloudflare Workers Analytics → 看請求量有沒有暴衝（abuse 訊號）
- **Anthropic 帳單**異常增加要回頭查這 worker 的 KV `global_YYYY-MM-DD` 計數
- **不要對 `static.cloudflareinsights.com/beacon.min.js` 加 SRI**（CF 會 rotate，會壞）

## 相關專案

- [ai-lab](https://github.com/ailifelabtw/ai-lab) — ailifelab.co 主站，CSP 已白名單此 worker
