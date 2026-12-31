# market-sim

Check what a launch text claims against your own documentation, then stress-test the text on made-up people, a fifth of them adversarial skeptics. You get a scorecard, a replay you can step through, and a signed receipt.

It runs as a command, as an MCP server and as a GitHub Action. It has no dependencies and needs no account.

![Scorecard of the example: 2 of 4 claims grounded, with the take-up of the unchanged and the rewritten text](examples/parcel/scorecard.svg)

## Try it

In the browser, with nothing to install: [caelaralabs.com/sim](https://caelaralabs.com/sim/). On your own computer:

Needs Node 22.13 or later.

```sh
npx github:caelaralabs-ops/caelara-market-sim demo
```

This runs the example in `examples/parcel`: a made-up product with an honest README and a launch text that is not. Open `market-sim-report/report.html` afterwards.

With your own text, inside your repository:

```sh
npx github:caelaralabs-ops/caelara-market-sim run LAUNCH.md
npx github:caelaralabs-ops/caelara-market-sim audit LAUNCH.md   # only check the claims, exit code 1 if one is not backed
```

## GitHub Action

```yaml
on: pull_request
permissions: { contents: read, pull-requests: write }
jobs:
  launch-check:
    runs-on: ubuntu-latest
    steps: [{ uses: actions/checkout@v7 }, { uses: caelaralabs-ops/caelara-market-sim@v0.1.1 }]
```

It checks `LAUNCH.md` if there is one, and the pull request description if not. The check fails when a claim is not backed by the README or the docs, and the scorecard is posted on the pull request. A description is free prose, so there only figures, absolute promises and contradictions stop it. All settings are in [action.yml](action.yml).

On a pull request from a fork GitHub gives no right to comment. The scorecard is then in the job summary.

## MCP server

```json
{ "mcpServers": { "market-sim": { "command": "npx", "args": ["-y", "github:caelaralabs-ops/caelara-market-sim", "mcp"] } } }
```

| Tool | What it does |
|---|---|
| `simulate_launch` | Checks the claims, runs the stress test, returns the rewrite, the open objections and a receipt |
| `audit_claims` | Only checks the claims |
| `select_bandit_variant` | Chooses which message variant to show next (Thompson sampling) |
| `verify_receipt` | Checks a receipt against the key set of its signer |

`market-sim mcp --http 8787` serves the same tools at `http://127.0.0.1:8787/mcp`, for programs on this computer only.

## What it does

1. **Reads your documentation** into a small typed graph: documents, sections, facts, and the sentences that state a limit.
2. **Checks each claim.** It refuses a figure the docs do not have, an absolute promise they do not make ("fastest", "zero latency"), a statement they deny, and a statement whose words are mostly not in them.
3. **Lets people react.** Builders, team leads, reviewers and skeptics each say what holds them back.
4. **Lets it spread** over a network of acquaintances, round by round.
5. **Rewrites the text at half time.** It takes out what the docs do not back, and answers the skeptics' main objections with sentences from the docs. An objection the docs cannot answer is listed as a gap.
6. **Measures the difference** against a control: the same people and the same luck, with the text left as it was.

## What the numbers mean, and what they do not

- The people are made up. **The take-up is not a forecast**, and no real market data is behind it. Use it to compare two texts and to find open objections.
- By default the people react by simple rules, in which a text that answers more worries appeals more. So with rules a lift mostly says that your docs had answers your text left out. The rules are in [src/launch.mjs](src/launch.mjs).
- With `--llm` a language model plays the people. Models tend to be kinder than people.
- The claim check compares words and numbers. It does not understand meaning, so a true claim in other words can be refused, and a false one made from the words of your docs can pass. Sentences with fewer than two content words are not checked.
- It checks against your docs. If they are wrong, it will not notice.

## A language model, if you want one

`--llm` uses the first of these it finds:

| | |
|---|---|
| `MARKET_SIM_BASE_URL`, `MARKET_SIM_MODEL`, and `MARKET_SIM_API_KEY` if needed | Any OpenAI-compatible endpoint or gateway |
| `DEEPSEEK_API_KEY`, or `OPENAI_API_KEY` with `MARKET_SIM_MODEL`, or `HF_TOKEN` | The hosted service |
| Ollama on port 11434, LM Studio on port 1234 | A model on your computer. Nothing leaves it |

Keys are read from the environment, sent only to their own service, and never printed.

## Receipts

A receipt is a compact JWS signed with Ed25519, so any JOSE library can check it. It holds hashes of the text, the docs and the result, and the scores, but not the text. The format and the key fields are the ones the public [Open Edge Network](https://edge.caelaralabs.com) verifier checks.

```sh
npm install -g github:caelaralabs-ops/caelara-market-sim
market-sim keygen signing.key.json                      # keep this file secret, publish the key set it prints
MARKET_SIM_SIGNING_KEY=signing.key.json market-sim run LAUNCH.md
market-sim verify market-sim-report/receipt.json --jwks https://example.com/jwks.json
```

Without a key of your own, each run makes one. Such a receipt shows that the file was not changed. It does not show who made it. No receipt shows that a result will come true.

## Use it from code

```sh
npm install github:caelaralabs-ops/caelara-market-sim
```

```js
import { simulateLaunch, readDocs, scorecardSvg } from '@caelaralabs/market-sim'
const result = await simulateLaunch({ brief: 'Your launch text.', docs: readDocs('.') })
```

`claim-gate.mjs`, `launch.mjs`, `simulator.mjs`, `bandit.mjs`, `receipts.mjs` and `scorecard.mjs` use no Node modules, so they also run in a browser or an edge worker.

## Licence

MIT, © 2026 Caelara Labs LLC. The network of acquaintances follows Watts and Strogatz (1998), the gamma draws Marsaglia and Tsang (2000). All code is written for this project.
