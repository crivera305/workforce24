# Open AI Workforce UI

Start the local workforce management UI and open it in the browser. Do this immediately with tools — do not ask clarifying questions first.

1. From the repo root, run:

```bash
npm --prefix orchestrator run ui:open
```

2. When the command prints the URL (default `http://workforce.localhost:3924`), open that URL in the system browser if it did not open automatically (`open http://workforce.localhost:3924` on macOS).

3. Reply with only:
   - that the Workforce UI is open
   - the URL
   - one line on what you can manage there (employees, workflows, executions, tasks)

Do not refactor code. Do not start unrelated servers unless `ui:open` fails.
