# Browser client source

The browser loads a single `/app.js` module and a single `/styles.css`
stylesheet, but the source is kept in small, ordered parts so editors and local
LLMs do not have to read one huge file:

- `app/*.js` — plain JavaScript fragments in one shared module scope. They are
  concatenated in filename order (`01-…`, `02-…`, …) and served at `/app.js` by
  `ui/server.ts` via `ui/client-source.ts`. Only the first part holds `import`
  statements; later parts may refer directly to symbols declared in earlier
  parts, just like one file.
- `styles/*.css` — CSS fragments in cascade order, concatenated in filename
  order and served at `/styles.css`.

Rules for editing parts:

- Keep the numeric filename prefixes; they define execution/cascade order.
- Do not create circular expectations across parts; if you add code to part N,
  it can use declarations from parts 1..N (function declarations hoist within
  the concatenated module, but top-level `const`/`let` initializers run in
  order).
- The server assembles `/app.js` and `/styles.css` from these parts at request
  time; there is no checked-in bundle to edit.
- `readClientAppSource()` / `readClientStylesSource()` in
  `ui/client-source.ts` return the same concatenated text for tests.
