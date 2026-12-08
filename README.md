# CardioSimple Faculty Fitness Study: pages

The static pages for the study, served by GitHub Pages:

- `index.html`: the study information, consent and sign-up form. It gives each person a study code and an
  *Open in CardioSimple* link.
- `dashboard.html`: the researcher dashboard. You unlock it with the study passphrase.

**There is no data and no secret in this repository.** Participant data lives in a Cloudflare Worker + D1
database. Names and emails are sealed in the participant's browser with the public key in
`assets/config.js`. Only the dashboard can open them, by unwrapping the private key with the passphrase,
inside the researcher's browser.

The source of truth is `CardiacRehab0-ios/study_kit/` in the app repository. Edit it there and copy it here.
