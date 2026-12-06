---
title: Signing in and your account
---

## Sign in

![The sign-in page](img/login.jpg)

Open the site and enter your email and password. There is no public sign-up: you join through an **invitation link** that a platform admin or an organization admin gives you. After signing in you land on your project.

**Used for:** entering your workspace. Your session lasts until you sign out or reset your password.

## Create an account

![The sign-up page](img/signup.jpg)

The sign-up page exists, but the server normally runs in **invite-only** mode, so an account is created only through an invitation.

## Accepting an invitation

![An invalid invitation link](img/invite-invalid.jpg)

An invitation link works once. If the link is wrong, used or expired, this message appears and you should ask for a new one. When it is valid you choose your name and a password (see the screens under "Organizations and members").

## Forgot your password

![Asking for a reset link](img/forgot-password.jpg)

Enter your email and press **Send the link**. The page always answers the same way, whether the email exists or not, so nobody can find out who has an account.

![The page after sending](img/forgot-password-sent.jpg)

The email contains a link that works **once and for one hour**. It needs the mail account to be set up on the server (`EMAIL_USER` and `EMAIL_PASS`).

![Choosing a new password](img/reset-password.jpg)

Choose and repeat a new password. Afterwards you are **signed out everywhere**, and you sign in with the new password.

## Email confirmation

New accounts get a message to confirm their email address. Until it is confirmed a reminder banner is shown, but sign-in is **not blocked**. (Requiring confirmation is planned.)
