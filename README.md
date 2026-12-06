# [vault]

Static site for work-in-progress music. No build step.

- beats, loops: published in this repo (`library.json` + `audio/`), visible to everyone, editable only by the owner
- local: anyone can drag audio here; files stay in that person's browser and are never uploaded

## Owner mode
1. GitHub, Settings, Developer settings, Personal access tokens, Fine-grained tokens, Generate new token
2. Repository access: only this repository. Permissions: Contents, Read and write
3. On the site click "Owner login" at the bottom, enter `user/repo` and the token (kept only in your browser)
4. Drop audio in beats or loops: it is committed to the repo and the site updates after about a minute

Files over 50 MB are refused. Published audio is public and stays in the git history after removal.
