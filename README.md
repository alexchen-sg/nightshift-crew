# Night Shift Crew

A Node.js process coordinating two Omega agents (`@future-agi/omega-core`) for a continuous dependency night-watch chore.

## What the Omega Agents Do
- **Inspector**: Fetches public npm registry metadata for a rotating batch of 3 packages per pass and flags risks (such as deprecation, heavy dependencies, or missing licenses).
- **Reviewer**: Checks the inspector's notes against the raw evidence, flagging any mismatched or invented facts and replying with `APPROVED` or `CORRECTED`.

## Checkpointing and Resilience
`runs/state.json` is saved after every completed pass. If the process is restarted or interrupted, it automatically resumes from the last completed pass instead of repeating finished work.

## How to Run
1. Install dependencies:
   ```bash
   npm install
   ```
2. Run the night shift crew:
   - **Local Ollama**:
     ```bash
     MODEL_MODE=ollama OLLAMA_MODEL=qwen2.5:0.5b node crew.mjs
     ```
   - **OpenAI-Compatible Cloud API**:
     ```bash
     MODEL_BASE_URL=https://api.example.com/v1 MODEL_API_KEY=your-key MODEL_NAME=your-model node crew.mjs
     ```
3. Control execution parameters with environment variables:
   - `PASS_MS`: Interval between passes (default: 12 minutes).
   - `TOTAL_MS`: Total runtime limit (default: ~6 hours and 5 minutes).

4. **Summarize a Run**:
   Run the summary script to inspect completed passes, resumes, start/end times, and duration:
   ```bash
   node summarize.mjs
   ```

## Overnight Run Evidence (`runs/`)
An actual overnight run yielded the following results:
- **Started**: `2026-12-22T12:59:34Z`
- **Total Duration**: ~6.08 hours across 18 completed passes
- **Resumes**: Resumed from checkpoint 3 times after restarts
- **Finished**: `2026-12-22T19:04:34Z`
- **Handover Report**: Detailed pass findings are available in `runs/morning-report.md`.

## Acknowledgments & License
Built for the WeMakeDevs Night Shift hackathon. The crew runs on Omega (`@future-agi/omega-core`), and the summarizer script and documentation were built with Tirion.

Licensed under the **MIT License** (see the [LICENSE](LICENSE) file).
