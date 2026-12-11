---
description: Connect an email account, a chat app (WhatsApp, Signal …) or a network to post to (Farcaster, Bluesky, LinkedIn …)
argument-hint: "[e.g. my gmail, whatsapp]"
---

Connect $ARGUMENTS to my Open Media.

Use the open-media-inbox skill. For email, ask for the mailbox settings and an app password (never my main password), then `connect_mailbox`. For a chat app, warn me first that the network does not approve bridges, then `chat_network_sign_in_options` and `start_chat_network_sign_in`, showing me each step (such as a QR code). For Gmail or Outlook sign-in, or a social network (Farcaster, Bluesky, LinkedIn …), hand me the link from `open_in_app` (`email`) or `connect_network`. Show what is connected now with `list_mailboxes`, `list_chat_networks` and `list_connected_networks`.
