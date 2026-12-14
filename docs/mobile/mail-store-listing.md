# Runova Mail: texts for the stores

What goes into App Store Connect and the Play Console for `com.runovahq.mail`. The headings below are
read by `scripts/mail-store-listing.test.mjs`, which holds each text to the length its store allows.

## Name

```
Runova Mail
```

## App Store subtitle

```
Email on your own server
```

## Play short description

```
The mail app for your own email server. Fast, native, and it works offline.
```

## App Store promotional text

```
Read, write and search the mail of your own server, with or without a connection. Notifications come to you, and what your mail says never passes through anyone else.
```

## App Store keywords

```
email,mailbox,inbox,self-hosted,server,domain,private,offline,custom domain,imap alternative
```

## Description

```
Runova Mail is the app for people who keep their email on a server of their own. It signs in to a Runova Mail server, shows your conversations as they arrive, and keeps recent mail on your phone so you can go on without a connection.

READ
- Conversations, with files and pictures in their place
- Folders, labels and stars, and a swipe to archive or delete
- Search that finds words, people, dates and files, offline too
- Pictures from the web stay out until you ask, so nobody learns that you read their mail

WRITE
- Formatted text, photos and files
- Undo after sending, or send at a later time
- Drafts that save themselves and go on in the browser
- Your own signature and addresses

NOTIFICATIONS
- Who wrote and what about, with buttons to archive, delete or answer
- The text comes from your own server. Our service only wakes the phone and never learns who wrote or what

SEVERAL ACCOUNTS
- Accounts on one server or on many, side by side
- A lock with your face, your finger or the code of your phone

You need an account on a Runova Mail server. Anyone can set one up for free, at their own domain, with the Runova desktop app or one line in a terminal: https://runovahq.com/features/mail

There are no ads and no analytics in the app.
```

## Notes for the people who review it

They need a mail server to sign in to. Make one for this on a small server, with a person `review` who has
a dozen made-up letters, and keep it running while the app is in review.

- App Store Connect, App Review Information: tick "Sign-in required" and enter the address and password of
  `review`. Put this in Notes, with the address filled in:

  ```
  Runova Mail is an email app for self-hosted mail servers. We keep a server for this review.
  On the first screen enter the server mail.<domain>, then the email address and password above.
  Notifications also need a free account on runovahq.com: Settings, Notifications, Turn on.
  Everything else works without it.
  ```

- Play Console, App content, App access: choose that all or some of it is restricted, and give the same.

## Privacy answers

- The policy is `https://runovahq.com/privacy#runova-mail`.
- App Privacy (Apple) and Data safety (Google): messages and contacts stay between the phone and the server
  of the person's own choice, so we do not collect them. With notifications on, we hold a push token and the
  Runova account's email address, for the app to work, linked to the user and never for tracking.
- No ads, no analytics, no crash reporting. The camera is for a photo in a message only.
- Export: the app uses the encryption of the system and HTTPS.
