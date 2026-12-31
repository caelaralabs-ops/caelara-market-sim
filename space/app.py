"""Market Sim: check launch claims against documentation, then stress-test the text. A Gradio app and an MCP server."""
import base64
import html
import json
import os
import shutil
import subprocess
import threading
import time
import urllib.parse
import urllib.request
from pathlib import Path

import gradio as gr

HERE = Path(__file__).parent
SITE_KEYS = "https://caelaralabs.com/sim/jwks.json"
LIMITS = {"text": 4000, "docs": 12000, "title": 60}
MODEL_RUNS_PER_DAY = int(os.environ.get("MODEL_RUNS_PER_DAY", "40"))
_lock, _day = threading.Lock(), {"day": "", "runs": 0}


def _node() -> str:
    found = os.environ.get("NODE_BINARY")
    if found:
        return found
    try:
        from nodejs_wheel.executable import ROOT_DIR

        for path in (Path(ROOT_DIR) / "bin" / "node", Path(ROOT_DIR) / "node.exe"):
            if path.exists():
                return str(path)
    except ImportError:
        pass
    return shutil.which("node") or "node"


NODE = _node()


def _may_use_model() -> bool:
    """The model is shared by every visitor, so a day has a fixed number of runs with it. After that, fixed rules decide."""
    if not os.environ.get("HF_TOKEN"):
        return False
    with _lock:
        today = time.strftime("%Y-%m-%d", time.gmtime())
        if _day["day"] != today:
            _day.update(day=today, runs=0)
        _day["runs"] += 1
        return _day["runs"] <= MODEL_RUNS_PER_DAY


def _run(request: dict, model: bool = False) -> dict:
    env = {k: os.environ[k] for k in ("PATH", "SYSTEMROOT", "MARKET_SIM_MODEL", "MARKET_SIM_SIGNING_KEY_JSON") if k in os.environ}
    if model:
        env["HF_TOKEN"] = os.environ["HF_TOKEN"]
    try:
        done = subprocess.run([NODE, str(HERE / "runner.mjs")], input=json.dumps(request), capture_output=True, encoding="utf-8", env=env, cwd=HERE, timeout=150)
        out = json.loads(done.stdout)
    except (subprocess.TimeoutExpired, json.JSONDecodeError, OSError):
        raise gr.Error("The test did not finish. Try again.") from None
    if out.get("error"):
        raise gr.Error(out["error"])
    return out


if "MARKET_SIM_SIGNING_KEY_JSON" not in os.environ:  # a key for as long as this process runs; receipts carry its public part
    os.environ["MARKET_SIM_SIGNING_KEY_JSON"] = json.dumps(_run({"op": "keygen"})["private"])


def _check(text: str, documentation: str, title: str = "") -> None:
    for name, value, limit in (("launch text", text, LIMITS["text"]), ("documentation", documentation, LIMITS["docs"]), ("name", title, LIMITS["title"])):
        if len(value or "") > limit:
            raise gr.Error(f"The {name} can be at most {limit:,} characters.")
    if not (text or "").strip():
        raise gr.Error("Paste a launch text first.")


def audit_claims(launch_text: str, documentation: str) -> str:
    """
    Check each claim of a launch text against documentation. Returns every claim with its status: grounded, number (a figure the documentation does not contain), absolute (a promise it does not make), contradicted (it says the opposite) or unsupported. Compares words and numbers, not meaning.

    Args:
        launch_text (str): The text to check, up to 4,000 characters.
        documentation (str): The facts to check it against, for example a README, up to 12,000 characters.
    """
    _check(launch_text, documentation)
    return json.dumps(_run({"op": "audit", "text": launch_text, "docs": documentation or ""}), ensure_ascii=False)


def _stress(launch_text, documentation, title):
    _check(launch_text, documentation, title)
    return _run({"op": "stress", "text": launch_text, "docs": documentation or "", "title": title or ""}, model=_may_use_model())


def stress_test(launch_text: str, documentation: str, title: str = "Launch test") -> str:
    """
    Show a launch text to 50 made-up people, a fifth of them adversarial skeptics. Checks the claims, lists the objections left open, answers them from the documentation at half time and measures the lift against an unchanged control. Returns the result, a 1200x630 SVG scorecard and an Ed25519 signed receipt. Synthetic: not a forecast.

    Args:
        launch_text (str): The text to test, up to 4,000 characters.
        documentation (str): The facts behind it, up to 12,000 characters.
        title (str): A short name for the scorecard, up to 60 characters.
    """
    return json.dumps(_stress(launch_text, documentation, title), ensure_ascii=False)


def _site_keys() -> dict:
    with urllib.request.urlopen(urllib.request.Request(SITE_KEYS, headers={"User-Agent": "market-sim-space/1.0"}), timeout=10) as r:
        return json.loads(r.read(100_000))


def _verify(receipt):
    token = (receipt or "").strip()
    if len(token) > 50_000:
        raise gr.Error("That is too long to be a receipt.")
    own = json.loads(os.environ["MARKET_SIM_SIGNING_KEY_JSON"])
    keys = [{k: v for k, v in own.items() if k != "d"}]
    try:
        keys += _site_keys().get("keys", [])
    except (OSError, ValueError):
        pass
    return _run({"op": "verify", "receipt": token, "jwks": {"keys": keys}})


def verify_receipt(receipt: str) -> str:
    """
    Check a signed receipt: that it was not changed, and that its key is one this Space or caelaralabs.com publishes.

    Args:
        receipt (str): The receipt token, three parts separated by dots.
    """
    return json.dumps(_verify(receipt), ensure_ascii=False)


STATUS = {"grounded": "✅ Backed", "number": "⛔ Figure not in the documentation", "absolute": "⛔ Promise not in the documentation", "contradicted": "⛔ The documentation says the opposite", "unsupported": "⛔ Not in the documentation"}


def _list(title: str, rows: list, empty: str) -> str:
    """Label over text, one entry under the other, so it reads the same on a phone. Everything from outside is escaped."""
    e = html.escape
    items = "".join(f'<li><b>{e(label)}</b><span>{e(body)}</span>{f"<small>{e(note)}</small>" if note else ""}</li>' for label, body, note in rows)
    return f'<h3 class="ms-h">{e(title)}</h3>' + (f'<ul class="ms-list">{items}</ul>' if rows else f"<p>{e(empty)}</p>")


def _show(launch_text, documentation, title):
    r = _stress(launch_text, documentation, title)
    n, s = len(r["claims"]), r["score"]
    alt = f"Scorecard: {r['grounded']} of {n} claims backed. Take-up {100 * s['before']:.1f}% before and {100 * s['after']:.1f}% after the rewrite."
    card = f'<img src="data:image/svg+xml;charset=utf-8,{urllib.parse.quote(r["card"])}" alt="{html.escape(alt)}" width="1200" height="630" style="width:100%;height:auto;border-radius:10px">'
    by = "fixed rules" if r["settings"]["reactions"] == "rules" else r["settings"]["reactions"]
    head = "No checkable claim found in the text." if not n else f"All {n} claims are backed." if r["grounded"] == n else f"{n - r['grounded']} of {n} claims are not backed."
    summary = f"### {head}\nReactions by {by}. {r['note']}".strip()
    claims = _list("Claims", [(STATUS.get(c["status"], c["status"]), c["sentence"], c.get("reason")) for c in r["claims"]], "Nothing to check: the text states no fact.")
    said = _list("What the skeptics said", [(f"{o['people']} of 50", o["text"], "") for o in r["objections"]], "No objection was left open.")
    changes = _list("The rewrite at half time", [("Added" if c["kind"] == "added" else "Taken out", c["text"], "") for c in r["changes"]] + [("Still open", g["objection"], "The documentation has no answer to this.") for g in r["gaps"]], "Nothing to change.")
    return summary, card, claims, said, changes, r["receipt"]["token"], "", gr.Column(visible=True)


def _verdict(token):
    r = _verify(token)
    return "✅ Valid: signed with a published key and unchanged." if r["ok"] else f"⛔ Refused: {r['reason']}."


def _tampered(token):
    """Adds one backed claim inside the receipt and keeps the old signature, the way a forger would."""
    try:
        head, body, sig = token.split(".")
        inside = json.loads(base64.urlsafe_b64decode(body + "=" * (-len(body) % 4)))
        inside["body"]["claims"]["grounded"] += 1
        return _verdict(f"{head}.{base64.urlsafe_b64encode(json.dumps(inside, separators=(',', ':')).encode()).decode().rstrip('=')}.{sig}")
    except (ValueError, KeyError, TypeError):
        raise gr.Error("Run the test first.") from None


EXAMPLE = [
    "Parcel is a job queue for Node that stores its jobs in one SQLite file. There is no server to run.\n\nIt handles 40,000 jobs per second and works across several machines.\n\nA revolutionary way to run background work, trusted by thousands of teams.",
    "Parcel is a made-up product for this example. It is a small job queue for Node that stores its jobs in one SQLite file, so there is no server to run.\n\nRequires Node 22 or later. It runs on Linux, macOS and Windows.\n\nOne process may write at a time. It does not work across several machines.\n\nIn our benchmark a laptop handled 4,000 jobs per second.\n\nMIT licensed. Jobs stay on your own disk and nothing is sent to us.",
    "Parcel",
]
WHERE = "The launch text is sent to a language model through the Hugging Face router. Nothing is stored." if os.environ.get("HF_TOKEN") else "Your text stays in this Space and is not stored."

CSS = """
.ms-h{margin:20px 0 8px;font-size:18px;font-weight:600}
.ms-list{list-style:none;margin:0;padding:0}
.ms-list li{display:grid;grid-template-columns:minmax(0,220px) minmax(0,1fr);gap:4px 20px;margin:0;padding:12px 0;border-top:1px solid var(--border-color-primary)}
.ms-list b{font-weight:600}.ms-list small{grid-column:2;font-size:14px;color:var(--body-text-color);opacity:.78}
@media(max-width:640px){.ms-list li{grid-template-columns:minmax(0,1fr)}.ms-list small{grid-column:1}.ms-texts{flex-direction:column}}
"""
with gr.Blocks(title="Market Sim") as demo:
    gr.Markdown("# Market Sim\nSee which claims in a launch text your documentation does not back, and what 50 made-up readers would object to.")
    with gr.Row(elem_classes="ms-texts"):
        text = gr.Textbox(min_width=300, label="Launch text", lines=9, max_length=LIMITS["text"], value=EXAMPLE[0])
        docs = gr.Textbox(min_width=300, label="Documentation it must agree with", lines=9, max_length=LIMITS["docs"], value=EXAMPLE[1])
    name = gr.Textbox(label="Name on the scorecard", max_length=LIMITS["title"], value=EXAMPLE[2])
    go = gr.Button("Run the test", variant="primary")
    gr.Markdown(WHERE)
    with gr.Column(visible=False) as result:
        summary = gr.Markdown()
        card = gr.HTML()
        claims, said, changes = gr.HTML(), gr.HTML(), gr.HTML()
        token = gr.Textbox(label="Signed receipt (Ed25519)", lines=3, max_lines=3, interactive=False, buttons=["copy"])
        with gr.Row():
            verify, tamper = gr.Button("Check the receipt"), gr.Button("Forge it, then check")
        verdict = gr.Markdown()
    gr.Markdown("A synthetic test with made-up people: not a forecast. [Source on GitHub](https://github.com/caelaralabs-ops/caelara-market-sim) · [Caelara Labs](https://caelaralabs.com) · MIT")
    go.click(_show, [text, docs, name], [summary, card, claims, said, changes, token, verdict, result], api_visibility="private")
    verify.click(_verdict, token, verdict, api_visibility="private")
    tamper.click(_tampered, token, verdict, api_visibility="private")
    gr.api(audit_claims, api_name="audit_claims")
    gr.api(stress_test, api_name="stress_test")
    gr.api(verify_receipt, api_name="verify_receipt")

demo.queue(default_concurrency_limit=2, max_size=20)
if __name__ == "__main__":
    demo.launch(mcp_server=True, css=CSS)
