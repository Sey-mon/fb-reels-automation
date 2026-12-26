# Google Sheets Queue Schema

Create a Google Sheet with a tab named **`ReelsQueue`** and add the following header row in Row 1:

| Column | Example Value | Purpose |
| :--- | :--- | :--- |
| `row_id` | `1` | Unique ID (1, 2, 3...) used to match and update the row |
| `topic` | `3 morning habits that double focus` | The Reel topic or prompt |
| `tone` | `Energetic & practical` | Optional style/tone passed to the LLM |
| `status` | `Pending` | Set to `Pending` to queue. Workflow sets `Processing` → `Published` |
| `script` | *(auto-filled)* | Generated voiceover script |
| `caption` | *(auto-filled)* | Generated Facebook caption & hashtags |
| `video_id` | *(auto-filled)* | Meta Reel `video_id` returned on publish |
| `published_at` | *(auto-filled)* | ISO timestamp when published |
| `error_message` | *(auto-filled)* | Optional column for error logging |
