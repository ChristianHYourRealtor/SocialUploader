# Pino Agency Social Studio
Private single-user starter application. The static interface can be opened directly in a browser for a preview; live uploads require Node.js 22+, HTTPS hosting and approved API credentials. No live API calls have been tested.

## Setup
1. Create a private GitHub repository and upload the contents of this folder (not your secrets).
2. Install Node.js 22 or later. Run `npm install`.
3. Copy `.env.example` to `.env`, choose a strong unique password, and configure credentials below. Never commit `.env`.
4. Run `npm start`. Open http://localhost:3000 and sign in with the configured username/password.
5. For remote access, deploy to a Node host with persistent disk for `data/`, HTTPS, and an always-running process. GitHub Pages alone cannot run the server. Configure a reverse proxy with request limits and rate limiting. Set `PUBLIC_BASE_URL` to the HTTPS origin for Instagram. Keep the app private; only an unguessable, time-limited media URL is exposed for Instagram ingestion.

## Platform setup (manual access tokens in this starter)
- YouTube: Google Cloud project, YouTube Data API v3, OAuth access token with youtube.upload scope. Unverified API projects may be restricted to private uploads. https://developers.google.com/youtube/v3/docs/videos/insert
- TikTok: approved Content Posting API app with video.upload permission and user access token. This version uploads to TikTok inbox, not direct public posting. Finish the post in TikTok. Direct Post requires separate approval and user experience requirements; private internal uploader apps may not qualify. https://developers.tiktok.com/doc/content-posting-api-get-started-upload-content
- Facebook: Page access token and Page ID with appropriate publishing permissions, not a personal profile. https://developers.facebook.com/docs/video-api/guides/reels-publishing/
- Instagram: professional account linked to a Facebook Page for this Graph API integration, appropriate publishing permissions and a token authorized for that account. https://developers.facebook.com/docs/instagram-platform/content-publishing/
- Check the supported Graph API version and current platform requirements before deployment. Tokens expire; replace them manually in `.env` and restart. This starter does not implement OAuth login or refresh.

## Behavior and limitations
Caption builder uses the OpenAI API for distinct platform copy, YouTube tags and suggested keywords. Use an already formatted vertical MP4 (H.264/AAC recommended); no transcoding or automatic cropping. Maximum upload 500 MB, platform limits may be lower. Scheduling and history use a local JSON file and require persistent storage and an online server. Submitted means accepted by an API, not verified public publication. Failed or interrupted uploads may have succeeded remotely; verify before resubmitting. No automatic retries, analytics, cancellation or deletion interface. Uploaded videos remain on disk until manually removed; back up and protect data. This is a starter, not production-hardened or platform-certified software. Test with non-sensitive videos first and review brokerage advertising requirements. Use only content you are authorized to publish.

## AI SEO setup
Selecting a video automatically starts transcription and fills the master caption, title, platform captions, tags and keywords. Disable automatic analysis before selecting a video if you do not want audio sent to the AI provider. Regenerate is available for retries. A new video clears old captions and cancels the previous browser request. Publishing remains manual and requires review.
Set OPENAI_API_KEY in the server environment (separate API billing from ChatGPT). Optionally change OPENAI_MODEL to a compatible structured-output model. Install ffmpeg on the server for automatic video speech transcription. AI receives entered notes and, when automatic analysis is enabled (on by default), extracted audio from the first ten minutes of the video. No visual scene recognition or live keyword-volume research is included. Audio and temporary AI upload files are removed after processing. Review generated facts, listing attribution, fair housing compliance and captions before approving. AI does not guarantee search rankings. The standalone HTML is a UI preview only; live AI requires the backend. AI API calls have not been tested with a real key.

Branding: matches Credit to Keys source palette and font families; wordmark is text, not the original logo. Theme toggle is available.
