---
title: Market Sim
emoji: 🧪
colorFrom: gray
colorTo: blue
sdk: gradio
sdk_version: 6.34.0
python_version: "3.12"
app_file: app.py
pinned: false
license: mit
short_description: Check launch claims against your docs, then stress-test them
tags:
  - mcp-server
  - agents
  - fact-checking
---

# Market Sim

Paste a launch text and the documentation behind it. The Space lists every claim the documentation does not back, then shows the text to 50 made-up people, a fifth of them adversarial skeptics. You get a scorecard, the objections that stay open and a signed receipt.

It is a synthetic test. It is not a forecast.

## As an MCP server

- Streamable HTTP: `https://caelaralabs-ops-market-sim.hf.space/gradio_api/mcp/`
- SSE: `https://caelaralabs-ops-market-sim.hf.space/gradio_api/mcp/sse`

Tools: `audit_claims`, `stress_test`, `verify_receipt`.

## Settings

| Secret | What it does |
|---|---|
| `HF_TOKEN` | Lets a language model play the 50 people, through the Hugging Face router. The default is `Qwen/Qwen3.8-Flash-Next`; `Qwen/Qwen3.8-27B` answers while no provider serves the default. Without the secret, or when the model does not answer, fixed rules decide and the result is the same every time. |
| `MARKET_SIM_SIGNING_KEY_JSON` | The private key receipts are signed with. Without it the Space makes a key each time it starts, and a receipt carries the public part with it. |

With `HF_TOKEN` set, the launch text is sent to the model provider. Without it, the text stays in the Space. Nothing is stored either way.

Source: https://github.com/caelaralabs-ops/caelara-market-sim · Company: https://caelaralabs.com · MIT licensed.
