# Amanda's Arrangements · Inventory

Private inventory app for the Amanda's Arrangements decor collection: what she owns, how many, and which tote it's in.

- **Live:** https://inventory.amandasarrangements.com (Amanda edits; Michael views)
- **Requirements:** Inventory App Requirements v0.2 (kept with the business files)
- **Plan:** `IMPLEMENTATION_PLAN.md` (kept with the business files and in the Claude project)

## Stack

React + Vite + TypeScript as an installable PWA, hosted on GitHub Pages. Firebase provides Auth, Firestore and Storage. There are two Firebase projects:

| Environment | Firebase project | Who edits | Data |
|---|---|---|---|
| live | `aa-inventory` (owned by Amanda's business Google account) | Amanda only | Her real collection |
| local emulator | `demo-amandas-inventory` (nothing in the cloud) | anyone | Dummy data on your machine |

The app header shows **Local** when running against the emulator. A cloud test project can be added later if testing against real storage from a phone is needed.

## Access

Access is controlled by documents in the `members` collection, keyed by lower-cased email:

```
members/amanda@…   { role: "editor", name: "Amanda" }
members/michael@…  { role: "viewer", name: "Michael" }
```

Members are added and changed in the **Firebase console** only; the app can never write to `members`. Security rules allow members to read, and only editors to write. Sign-in is Google only, and the email must be verified.

## Local development

Requires Node 22+ and Java 21+ (for the emulators).

```bash
npm install
npm run emulators        # terminal 1: Auth, Firestore, Storage + UI at http://127.0.0.1:4000
npm run seed:emulator    # terminal 2, once: adds local members
npm run dev:emulator     # terminal 2: app at http://localhost:5173
```

In the emulator's Google popup, choose **Add new account** and use `amanda@example.com` (editor) or `michael@example.com` (viewer). Emulator data is saved to `.emulator-data/` between runs.

## Tests

```bash
npm test          # starts Firestore + Storage emulators, runs Vitest, shuts down
npm run typecheck
```

The security rules are tested in `tests/rules.test.ts`. CI runs typecheck and tests before every deploy.

## Deploying

Every push to `main` runs tests, builds and publishes to GitHub Pages.

The live Firebase config is committed in `.env.production` (it is not secret).

One-time setup (done):
1. Repo **Settings → Pages → Source: GitHub Actions**, custom domain `inventory.amandasarrangements.com`.
2. Firebase **Authentication → Settings → Authorized domains** includes `inventory.amandasarrangements.com`.

Security rules deploy separately, from your machine:

```bash
npx firebase login
npx firebase deploy --only firestore:rules,storage --project prod
```
