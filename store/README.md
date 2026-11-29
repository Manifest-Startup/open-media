# store

Store metadata kept as code.

- `release-notes/<release id>.md`: drafts written by `mobile release prepare` from commit subjects. A person edits and approves them; they must not promise unshipped features.
- iOS listing metadata can be pulled and pushed with Expo Metadata (`npx eas-cli metadata:pull` writes `store.config.json`). Google Play listings are managed through the Play Developer API or Play Console (Expo Metadata does not cover Play).
- Compliance answers (privacy nutrition labels, Data safety, encryption/export compliance, age rating, content rights) are factual statements. They come from a person who knows what the app does with data, never from an agent's guess. Record the answers and their source here when you have them.
