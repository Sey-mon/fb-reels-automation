# Meta Developer & Facebook Page Reels Setup

Meta's official Graph API (`/{page-id}/video_reels`) **only supports Facebook Pages** (not personal profiles). Follow these steps to obtain a non-expiring **Page Access Token** for n8n.

## 1. Find Your Facebook Page ID
1. Open your Facebook Page → **About** → **Page transparency** (or check your Page URL / Meta Business Suite URL `asset_id=...`).
2. Copy the numeric **Page ID** into `FB_PAGE_ID` in `.env`.

## 2. Create a Meta App
1. Go to [developers.facebook.com](https://developers.facebook.com/) → **My Apps** → **Create App**.
2. Choose **Other** → **Business** app type.
3. Add the **Facebook Login for Business** (or standard Graph API access) product.

## 3. Generate a Non-Expiring System User Token (Recommended)
Using a System User inside **Meta Business Portfolio** avoids the 60-day token expiration of personal user tokens:
1. Open [business.facebook.com/settings](https://business.facebook.com/settings).
2. Go to **Users → System Users** → **Add** (give it **Admin** role).
3. Click **Assign Assets** → **Apps** (assign your new Meta App with **Full Control**) and **Pages** (assign your Facebook Page with **Full Control / Create content**).
4. Click **Generate New Token**:
   - Select your Meta App.
   - Set **Token expiration** to **Never**.
   - Check permissions:
     - `pages_manage_posts`
     - `pages_read_engagement`
     - `pages_show_list`
5. Exchange/inspect the token in the Graph API Explorer (`GET /me/accounts?fields=id,name,access_token`) using that System User token to get the **Page Access Token** for your specific Page, and paste it into `FB_PAGE_ACCESS_TOKEN` in `.env`.

## 4. Quick Verification
Run this check before triggering n8n (replace `<PAGE_ID>` and `<PAGE_TOKEN>`):
```bash
curl -s "https://graph.facebook.com/v21.0/<PAGE_ID>?fields=id,name&access_token=<PAGE_TOKEN>"
```
You should see your Page's JSON `{ "id": "...", "name": "..." }`.
