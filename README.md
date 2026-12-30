# follow-gated-share

Landing pages where visitors paste your post link, follow you on X, and get your tools.

    npm start

Open http://localhost:3000/admin and log in with the password printed in the terminal.
Needs Node 22.9 or newer. There is nothing to install.

## Where data is kept

With `SUPABASE_URL` and `SUPABASE_SECRET_KEY` in `.env`, everything is kept in Supabase.
Without them, the app uses the local `data` folder.

For a new Supabase project, run `supabase.sql` in its SQL Editor. To copy local data into it, run `npm run migrate` once.

## Putting it online

### Netlify

1. Run `supabase.sql` in Supabase, including after an update that changes it.
2. Push to GitHub, then import the repository in Netlify. `netlify.toml` holds the build settings.
3. Add the environment variables listed under Vercel below, then deploy again.

### Vercel

1. Run `supabase.sql` in Supabase, including after an update that changes it.
2. Push to GitHub, then import the repository in Vercel. `vercel.json` holds the build settings.
3. Add these environment variables:
   - `SUPABASE_URL` and `SUPABASE_SECRET_KEY`: never put the secret key in code or in the browser
   - `ADMIN_PASSWORD`: a long password of your own
   - `BASE_URL`: your address, for example `https://mytools.com` (optional)
4. In Settings > Functions, pick the region closest to your Supabase project.

An edit can take up to 5 seconds to reach every visitor.

### Any other Node host

Use the same variables and start it with `npm start`.

## Code map

| File | Job |
|---|---|
| `server.js` | Starts the app on your computer or an ordinary host |
| `netlify/functions/app.mjs` | Starts the app on Netlify |
| `api/index.js` | Starts the app on Vercel |
| `src/fetch-adapter.js` | Lets the app run on Netlify's request format |
| `src/app.js` | Wires the parts together |
| `src/config.js` | Reads settings from the environment |
| `src/routes.js` | Maps requests to actions |
| `src/hook.js` | What a valid hook is, and X link checks |
| `src/state.js` | Reads data through a short cache |
| `src/storage.js` | Supabase, or local files |
| `src/session.js` | Admin login and visitor progress cookies |
| `src/landing-page.js` | Fills in `views/landing.html` |
| `views/` | HTML pages |
| `public/static/` | Styles and browser code |

## Good to know

- Following is not verified. The page opens X's follow screen, then trusts the visitor.
- Tool links are hidden until unlock, but anyone who has a link can share it.

Run the tests with `npm test`.



```
Resume this session with:
claude --resume af6908ff-9022-46f3-9d2f-690f51ed2579
```