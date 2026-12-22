# Google Photos card pictures

People signed in with Google on the **web** get a "This device / Google Photos" choice whenever they pick a card picture (footer button, Change picture, the picture styler's Replace picture). Everyone else, and the desktop and Android apps, still get the plain file picker.

## How it works

`src/lib/googlePhotos.ts` uses Google's Photos Picker API (scope `photospicker.mediaitems.readonly`). The app never sees the library, only the one picture chosen.

1. A Firebase `reauthenticateWithPopup` with the scope added returns an OAuth access token (first time shows Google's consent; later it's a quick popup). The token stays in memory for about 50 minutes and is never stored or synced.
2. `POST photospicker.googleapis.com/v1/sessions` gives a `pickerUri`. The dialog's "Open Google Photos" button opens it with `/autoclose` (a real click, so popup blockers allow it).
3. Poll the session until `mediaItemsSet`, list the item, download `baseUrl=w2048-h2048` with the bearer token, then delete the session.
4. The result is handed to the same `setFeatured` / `onReplace` path as a local file, so it is shrunk, saved on the device and synced like any other picture and works offline.

UI is in `src/notes/PictureSource.tsx` (`usePictureSource`).

## Not done / unverified

- Desktop and Android sign in through the system browser and only get an ID token, so there is no Photos access there yet. They keep the file picker.
- Not tried against real Google yet: needs the setup below first. In particular the CORS behaviour of the `baseUrl` download from a browser.

## Switching it on (Google Cloud console, project `notes-16f97`)

Firebase's project is also a normal Google Cloud project, so everything is at <https://console.cloud.google.com/> with `notes-16f97` selected in the top bar.

1. **Enable the API.** APIs & Services › Library › search "Google Photos Picker API" › Enable. (Not the older "Photos Library API": that one no longer lets apps browse a whole library.)
2. **Add the scope.** Google Auth Platform (or APIs & Services › OAuth consent screen) › Data access › Add or remove scopes › add `https://www.googleapis.com/auth/photospicker.mediaitems.readonly` › Update › Save. If it's under "manually add scopes", paste it in.
3. **Test users or publishing.** Google Auth Platform › Audience.
   - While the app is in **Testing**, only listed test users can grant the scope. Add `mark@marknotton.uk` (and anyone else who should try it) under Test users. Fine for just you.
   - To let anyone use it, choose **Publish app**. If Google marks this scope as sensitive, people will see an "unverified app" warning until you submit it for verification (privacy policy URL, a short demo video, homepage `https://notes.marknotton.uk`, authorised domain `marknotton.uk`). Verification takes days to weeks, so start in Testing.
4. **Check the web client.** APIs & Services › Credentials › the "Web client (auto created by Google Service)" used by Firebase:
   - Authorised JavaScript origins: `https://notes.marknotton.uk`, `https://auth.marknotton.uk` (the custom auth domain, if `VITE_FIREBASE_AUTH_DOMAIN` is set to it), `https://notes-16f97.firebaseapp.com`, and `http://localhost:5173` (or whichever port Vite uses) for testing.
   - Authorised redirect URIs: `https://auth.marknotton.uk/__/auth/handler` (plus the `firebaseapp.com` one while it's still in use). Only the web build uses the auth domain: desktop and Android sign in through `notes.marknotton.uk/auth/native/`.
   These are usually already right because Google sign-in works today.
5. **Check Firebase's allowed domains.** Firebase console › Authentication › Settings › Authorised domains should list `notes.marknotton.uk` and `localhost`.
6. **Try it.** Open the web app signed in with Google, open a note, press the picture button, choose Google Photos, accept Google's permission window, press "Open Google Photos", pick one picture.

If Google says "access blocked" or "app not verified" for a signed-in account, that account isn't a test user (step 3). If the dialog says "Google Photos isn't switched on for Notes yet", the API isn't enabled (step 1).
