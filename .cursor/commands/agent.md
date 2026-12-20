# Open Teams UI

Start the local Teams UI and open it in the browser. Do this immediately with tools — do not ask clarifying questions first.

1. From the repo root, run:

```bash
npm --prefix teams-app run ui:open
```

2. When the command prints the URL (default `http://teams.localhost:3924`), open that URL in the system browser if it did not open automatically (`open http://teams.localhost:3924` on macOS).

3. Reply with only:
   - that the Teams UI is open
   - the URL
   - one line on what you can manage there (members, workflows, executions, tasks)

Do not refactor code. Do not start unrelated servers unless `ui:open` fails.
