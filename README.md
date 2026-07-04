# Options Edge v7 Filter + AI Fix

Upload to GitHub with this structure:

index.html
package.json
vercel.json
api/
  _shared.js
  health.js
  scan.js
  ai-search.js
  debug.js
  best-for-thesis.js
  iv-anomalies.js

Vercel env:
MARKETDATA_TOKEN = your token

After deploy:
- /api/health should show version v7
- Use Broad Test first
