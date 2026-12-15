My Expenses — PWA update

Upload/replace these files in the ROOT of your existing GitHub Pages repository:
- index.html (replace the current one)
- manifest.webmanifest (new)
- service-worker.js (new)
- icons/ (new folder containing both PNG icons)

Important:
- This update keeps the existing localStorage key: my-expenses-v1.
- Do not change the website URL or clear browser/site data.
- Existing expenses on each device should remain in that device's browser storage.
- Data still does not sync between phones.
- GitHub Pages must serve the site over HTTPS for PWA installation.
