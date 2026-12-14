# Rep order site

Three pages:

| Page | Who | What it does |
|---|---|---|
| `/` | Customers | Public shop. Customers fill a cart and go to checkout. Add `?rep=Curtis` to the link to credit a rep. |
| `/rep.html` | You and Curtis (password) | Build an order and get a checkout link to text or email. See submitted orders, unlock card details, mark them entered. Edit the catalog and settings. |
| `/o/<code>` | Customers | Checkout: review the cart, enter contact, shipping, billing and card. |

## Deploy on Netlify (about 10 minutes)

1. Put the unzipped files in a private GitHub repo, then in Netlify use **Add new project → Import an existing project → GitHub**.
   Don't use Netlify's drag-and-drop deploy: it skips the server part (Functions), and checkout won't work.
   Developers can use the Netlify CLI instead (`npm i -g netlify-cli`, then `netlify deploy --prod` inside the folder).
2. **Site configuration → Environment variables**, add:
   - `REP_PASSWORD`: the password you and Curtis will use. Make it long.
   - `PURGE_DAYS` (optional): days before unentered card details are deleted automatically. Default 14.
3. Redeploy so the password takes effect.
4. Open `https://<your-site>/rep.html`, sign in, then go to **Settings**:
   - Set the shop name, the line under it, and the rep names.
   - Click **Create checkout key**. A file named `order-private-key-XXXX.json` downloads.
     **This file is the only way to read cards.** Save it in your password manager, and give Curtis a copy in person or by AirDrop.
5. Go to **Catalog** and import your products (see below).
6. Add `rep.html` to your home screen on your phones.

## Catalog

Paste rows or upload a CSV on the Catalog tab. Columns:

```
item #, name, price, category, colors, description, image URL
1725, 9-1/4" French Chef, 194, Kitchen Knives, Classic|Pearl, , 
```

`catalog-template.csv` is a starter file. Only two items are seeded, with prices from Cutco's 2025 retail catalog. Check those against current pricing.
Image URLs must start with `https://`.
Customers can't change prices: the server re-prices every cart from the catalog. Custom lines (special pricing, gift boxes) can only be added by reps.

## Daily flow

1. **Build order** tab → add items → **Create checkout link** → Text or Email it.
2. The customer opens the link, can adjust quantities if you allowed it, and submits.
3. **Submitted orders** tab → open the order → **Show card details** (load the key file the first time on each device).
4. Enter the order in the Cutco Orders app, type the Cutco order # and click **Entered in Cutco · delete card**.

## How the card protection works

- The customer's browser encrypts the card (RSA-OAEP 3072 + AES-256-GCM) with the site's public key before sending.
  The server only ever stores the locked version.
- The private key is generated in your browser and never uploaded. Someone who gets into the Netlify account or learns
  the rep password still can't read cards without the key file.
- Two encrypted copies are made at checkout: the order copy (card number, expiration, name and the security code) and the
  saved-card copy (number, expiration and name only, no security code).
- The order copy, including the security code, is deleted when the order is marked entered or cancelled, and automatically
  after `PURGE_DAYS`.
- The saved-card copy is kept on file indefinitely under the **Saved cards** tab, so returning customers don't have to
  re-type their card number. The security code is never saved; you collect it again when you place a repeat order, or use
  Cutco's card-on-file for a returning customer. Storing the security code long-term isn't allowed under card rules (PCI),
  which is why it's dropped. Remove a saved card any time from the Saved cards tab.
- The checkout key can't be swapped once it's set, so someone with the password can't quietly redirect cards to their own key.
  To replace it on purpose, set `ALLOW_KEY_RESET=true`, redeploy, create the new key, then remove the variable and redeploy again.
  Cards locked with the old key need the old file.

## Product images

Images are served from your own site, not Cutco's. The catalog's image column points at `/img/<item>.jpg`.
The first time an image is requested, your site fetches that one from Cutco once, stores its own copy, and
serves yours from then on. After you import the catalog, go to the Catalog tab and click **Cache all images**
once: it copies every product photo onto your site in one go, so nothing loads from Cutco during normal use.

If you change the catalog later and add items, click **Cache all images** again to pull the new ones.

## Things to know

- Check with your Vector office that collecting card details this way is allowed under your rep agreement, and that customers
  understand Cutco is the one charging them. The checkout page tells them so.
- "Remember on this device" keeps the private key in that browser. Only use it on your own phone or computer, with a screen lock.
- Anyone with the password can see customer names and addresses. Change `REP_PASSWORD` if a phone is lost.
- Storage is Netlify Blobs (built in, free tier is plenty). Nothing else needs setting up.
