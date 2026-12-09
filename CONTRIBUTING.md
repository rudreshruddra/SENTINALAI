# Contributing

Use feature branches, keep pull requests focused, and run the frontend build and backend test suite before opening a pull request. Never commit secrets; update `.env.example` when a configuration key changes.

From `backend`, run `python -m unittest discover -s tests -v` with the backend dependencies installed. These tests use isolated SQLite databases and also check foreign-key cleanup. CI runs this suite.

From `frontend`, run `npm run lint` and `npm run build`.

Optional browser regressions use Python Playwright with Chromium. Install them with `python -m pip install 'playwright>=1.48,<2'` and `python -m playwright install chromium`, then start `npm run dev` in `frontend`. From the repository root, run `python -m unittest discover -s frontend/tests -p '*regression.py' -v`. Set `FRONTEND_URL` or `CHROMIUM_PATH` when using a different frontend address or a system browser. The browser tests isolate API responses and leave account data unchanged.
