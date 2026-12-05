# What Notes costs to run

Notes runs on Firebase's pay-as-you-go Blaze plan. For a family with a few thousand notes, it should cost nothing, or pennies, a month. This page says where money could go, what keeps it low, and how to make sure a surprise can't get expensive.

Prices change, so check [Firebase pricing](https://firebase.google.com/pricing) before relying on any figure here.

## What's free each month

| Service | Free allowance (roughly) | Notes' use |
|---|---|---|
| Firestore | 50,000 reads, 20,000 writes and 20,000 deletes a day; 1 GB stored | Sync reads only what changed since last time. A few hundred reads a day per person is typical |
| Cloud Functions | 2 million calls a month, plus compute time | Triggers on note and group changes, the REST API, link previews, the daily clean-up |
| Authentication | Email and Google sign-in are free at this scale | |
| Cloud Storage | Pictures. Free allowances only apply to buckets in some US regions, so this europe-west2 bucket pays for what it stores | About 2p per GB a month. Pictures are resized to 2048 px WebP, typically 200–500 KB each |
| GitHub Pages | Free | The web app |

Also worth knowing:

- **Artifact Registry.** Each functions deploy stores a container image. Above 0.5 GB this costs about 8p per GB a month. When `firebase deploy` offers to set up a clean-up policy, say yes (or run `firebase functions:artifacts:setpolicy`).
- **Network.** Sync payloads are small. Picture downloads come out of the Storage bandwidth allowance, and each device keeps its own copy, so a picture is downloaded once per device.

**Expected bill: £0 to £1 a month.**

## What keeps it low

- **Sync only fetches changes,** from a saved position, never the whole collection. Deletions travel as small tombstones.
- **Edits are combined** while waiting to send, and notes save when you press Save (or a moment after you stop typing, with autosave), not on every keystroke.
- **The full check** (`syncManifest`) runs once a day and when your group membership changes, not on every launch.
- **The REST API caches** each person's notes in memory per instance, so Home Assistant polling every minute costs almost nothing.
- **Link previews are cached** for 7 days and rate limited per person.
- **Every function is capped** at 3 instances (`maxInstances`), so nothing can scale up into a big bill. The API also rate limits each token (60 a minute) and bad tokens (20 a minute per address).
- **The daily clean-up** removes old tombstones, expired invitations and stale link previews.

## Alerts aren't caps

A Cloud Billing budget **only sends emails**. It doesn't stop anything. Google bills for usage even after a budget is passed. Set one up anyway, so you hear about a problem early:

1. Open [Billing › Budgets & alerts](https://console.cloud.google.com/billing/budgets) for the billing account that pays for `notes-16f97`.
2. Create a budget for the project of **£5 a month**, with alerts at 50%, 90% and 100%.

## If you want a hard stop

There's no built-in spending cap. These are the options, from least to most effort:

1. **Rely on the limits above.** With 3 instances per function and rate limits on the public API, a runaway bill would need a sustained attack on the database itself, which the security rules limit to signed-in people reading their own notes.
2. **Turn on App Check** (reCAPTCHA Enterprise on the web) and enforce it for Firestore, Storage and Functions. Only real copies of the app can then use the backend. The desktop and Android apps would need App Check's debug or Play Integrity providers, so this needs testing before enforcing.
3. **A kill switch.** Connect a budget to a Pub/Sub topic and deploy a small function that removes the billing account from the project when the budget is passed ([Google's guide](https://cloud.google.com/billing/docs/how-to/disable-billing-with-notifications)). This **stops everything**, including sync and sign-in, until billing is turned back on by hand, and Google warns it can delete resources that need billing. It isn't built here. If you want it, a £20 budget is a sensible trigger.
4. **Watch usage** in the Firebase console (Usage and billing) now and then. The Firestore usage tab shows reads by day.
