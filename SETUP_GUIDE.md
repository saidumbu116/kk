# My Expenses — Free Multi-User Auto-SMS Guide (₹0)

Your free **Supabase** backend is **already created, secured, and connected**!

- **Project:** `my-expenses` (Mumbai `ap-south-1`, Free Plan — ₹0/month, no credit card)
- **URL:** `https://tztwqyxighyqwqffrjaa.supabase.co`
- **Database tables:** `user_profiles`, `expense_groups`, `expenses` (Row Level Security ON — every user can only see their own data)
- **Auto-SMS receiver:** Edge Function `sms-ingest` (deployed & active)
- **Frontend config:** [config.js](./config.js) (already filled in)

---

## Only 2 Steps Left for You

### Step 1: Upload these files to your GitHub Pages repo
> First open your **current** app and tap **Download backup** once (extra safety copy). All existing expenses stay safe under `my-expenses-v1` and upload automatically on your first sign-in.

Upload/replace in the **root** of your GitHub Pages repository:
- `index.html`
- `config.js`
- `service-worker.js`
- `manifest.webmanifest`
- `icons/` (unchanged)

---

### Step 2: Connect Your Phone (1-time setup)
1. Open your **My Expenses** site → tap **Auto-Sync**.
2. Tap **Create account** (email + password). Confirm your email if prompted, then sign in.
   - Your existing local expenses upload automatically!
3. Tap **Send test ₹1 SMS** to confirm automatic logging works end-to-end.
4. Tap **Copy link** to copy **your own private Auto-SMS link**.
5. Follow the 1-time guide right inside the app:
   - **iPhone:** Built-in **Shortcuts → Automation → Message → Run Immediately → Get Contents of URL (POST JSON `{ "sms": Shortcut Input }`)**.
   - **Android:** Free **MacroDroid → SMS Received** (plus optional **Notification Received** for PhonePe/Paytm/GPay/CRED/BHIM) **→ HTTP Request (POST JSON)**.

Any friend or family member can open the same website, create their own account, and get **their own private Auto-SMS link** and **their own private expense list**!

---

## Good to know about Supabase Free Tier
- **Cost:** ₹0, no credit card required.
- **Database:** 500 MB (hundreds of thousands of expenses).
- **Auto-SMS calls:** 500,000/month.
- **Inactivity pause:** If nobody uses the app or sends an SMS for **7 consecutive days**, Supabase pauses the free project until you click **Restore project** in the dashboard (your data is never deleted).
