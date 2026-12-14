# Amanda's Arrangements · Inventory

Private inventory app for the Amanda's Arrangements decor collection: what she owns, how many, and which tote it's in.

- **Live:** https://inventory.amandasarrangements.com (Amanda edits; Michael views)
- **Requirements:** Inventory App Requirements v0.2 (kept with the business files)
- **Plan:** `IMPLEMENTATION_PLAN.md` (kept with the business files and in the Claude project)

## Stack

React + Vite + TypeScript as an installable PWA, hosted on GitHub Pages. Firebase provides Auth, Firestore and Storage. There are two Firebase projects:

| Environment | Who edits | Data |
|---|---|---|
| `prod` | Amanda only | Her real collection |
| `dev` | Michael | Dummy data only |
| local emulator | anyone | Throwaway, on your machine |

The app header shows **Test data** or **Local** on anything that isn't prod.

## Access

Access is controlled by documents in the `members` collection, keyed by lower-cased email:

```
members/amanda@…   { role: "editor", name: "Amanda" }
members/michael@…  { role: "viewer", name: "Michael" }     ← in prod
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

One-time setup:
1. Repo **Settings → Pages → Source: GitHub Actions**.
2. Repo **Settings → Pages → Custom domain:** `inventory.amandasarrangements.com`, then tick **Enforce HTTPS** once the certificate is issued. (`public/CNAME` also carries the domain.)
3. Repo **Settings → Secrets and variables → Actions → Variables**: add `FIREBASE_API_KEY`, `FIREBASE_AUTH_DOMAIN`, `FIREBASE_PROJECT_ID`, `FIREBASE_STORAGE_BUCKET`, `FIREBASE_MESSAGING_SENDER_ID`, `FIREBASE_APP_ID` from the **prod** project's web app config. Until these exist, the site shows "Not connected yet."
4. In Firebase **Authentication → Settings → Authorized domains**, add `inventory.amandasarrangements.com`.

Security rules deploy separately, from your machine:

```bash
npx firebase use dev   && npx firebase deploy --only firestore:rules,storage
npx firebase use prod  && npx firebase deploy --only firestore:rules,storage
```

(Set the real project IDs in `.firebaserc` first.)

## Running against the dev project

Copy `.env.example` to `.env.local`, fill in the **dev** project's web config, keep `VITE_APP_ENV=dev`, then run `npm run dev`.
