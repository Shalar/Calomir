# Signing in

Local accounts, single sign-on with OpenID Connect, email and password reset, getting back in when the identity provider is down, and single-user mode. Password policies and two-factor sign-in rules are in [permissions.md](permissions.md#password-policies); the first administrator is created by the [setup wizard](installation.md#setup).

## Single sign-on (OIDC)

1. At the identity provider, create a confidential OIDC client using the Authorization Code flow with PKCE (S256). Register these URIs, replacing `<slug>` with the name you'll give the provider in the dashboard:
   - Redirect URI: `https://<dashboard>/api/auth/oidc/<slug>/callback`
   - Back-channel logout URI (optional): `https://<dashboard>/api/auth/oidc/<slug>/backchannel-logout`
   - Post-logout redirect URI: `https://<dashboard>/signin?signed_out` (where the provider sends people after Calomir signs them out there too). In **Keycloak** it's "Valid post logout redirect URIs"; in **Authentik**, add it as a redirect URI of type **Logout**.
2. Make the provider put the user's groups in a claim, `groups` by default:
   - **Keycloak:** add a "Group Membership" mapper with claim name `groups` and "Full group path" turned off.
   - **Authentik:** the `profile` scope already includes `groups`. Add the `offline_access` scope in the dashboard (scopes `openid profile email offline_access`), because Authentik only issues refresh tokens for that scope. In 2026.8 and later, also enable the authorization_code and refresh_token grant types on the provider.
3. In the dashboard, open **Settings → System → Single sign-on**, add the provider, and map IdP group names to dashboard groups. Then, under **Settings → System → Sign-in**, choose **Single sign-on only** or **Local accounts and single sign-on**.

How sign-in behaves:
- Users are created the first time they sign in, then matched by provider and subject.
- **Linking by email (optional, per provider).** With "Link to an existing local user with the same verified email" turned on, someone's first sign-in reaches the local user with the same email instead of creating a new one. All of these must hold, or a new user is created as usual:
  - the provider sends `email_verified: true` with the email, or the provider has "Trust this provider's email addresses" on and the local user confirmed that address in Calomir,
  - exactly one local user has that email (local users' emails are unique, ignoring case),
  - that user has no account at this provider yet.
  A disabled local user isn't linked: the sign-in is refused. Keycloak sends `email_verified` from each user's "Email verified" switch. Authentik's built-in email mapping always sends `false`, so with Authentik nothing is linked unless you give the provider your own email scope mapping that returns `"email_verified": True` (only if you trust how addresses get into Authentik). Once linked, the account belongs to the provider: its local password and two-factor sign-in are removed, its open sessions end, and its name, email and provider groups come from the provider from then on. Only turn this on for a provider whose email addresses you trust; anyone who can get a verified address there can claim the matching local account. "Trust this provider's email addresses" goes further: it links even when the provider calls the email unverified, so turn it on only where you control every account's address (for example your own Authentik, where users can't change their email). Without it, an unverified email gets a confirmation link sent to the local account's confirmed address instead.
- **Linking through a confirmation email.** With linking by email on, a first sign-in whose email the provider *doesn't* mark verified can still reach a local account. This works only when exactly one enabled local user has that address *confirmed in Calomir*, and email is set up (see [Email and password reset](#email-and-password-reset)). Calomir then holds the sign-in and sends a link to that confirmed address. Opening it in the same browser within 30 minutes links the two, as above. Otherwise the person can continue as a new user. Nobody can claim an account through an address they don't receive mail at.
- **When a first sign-in doesn't link.** If a new user is created although a local user has the same email, the sign-in's audit entry says why (`linkSkipped`: linking off, email unverified, several matches, disabled or already linked). **Settings → Users & Groups → Users** marks the new user. **Merge into …** then moves the provider account onto the local user, who keeps their groups and settings while their local password and two-factor sign-in are removed. The new user is deleted. If that local user is your only local administrator, keep another one, because the break-glass sign-in won't work for them any more.
- A user's name and email can be edited in **Settings → Users & Groups → Users** only for local users.
- Groups from mapped IdP groups are replaced at every sign-in.
- Every 5 minutes the session is checked again with the refresh token. If the IdP refuses, the session ends. If the IdP can't be reached, the session continues for up to 1 hour. A session without a refresh token lasts at most 8 hours.
- Switching to single sign-on only requires you to be signed in through the provider, and it signs out all local sessions. From then on only administrators can use a local password, and only at `/signin?local` (see [Recovery](#recovery)).

Plain-HTTP issuers are refused unless the provider is marked "Allow plain HTTP". Use that only on a trusted network.

### Automatic sign-in and signing out

**Settings → System → Single sign-on → Sign-in order** lists the sign-in methods, the providers and **Local accounts**. Drag them into the order you want; the sign-in page shows them in that order.

- **Automatic sign-in:**
  - Providers **above Local accounts** are tried automatically, in order, when a signed-out visitor opens Calomir. Each try is silent (OIDC `prompt=none`): someone already signed in at the provider is signed in to Calomir with no page and no click.
  - A provider without a session for them passes to the next one. When none is left, they see the sign-in page, or the visitors' Home, as usual, with no error.
  - In **Single sign-on only** mode every provider is tried.
  - Automatic sign-in runs once per browser session. It doesn't run after a sign-in error, after signing out, or at `/signin?local`, which always shows the full sign-in page (useful for signing in with a local admin account).
  - It's off until you move a provider above Local accounts.
- **Signing out** of Calomir also signs out of the provider (OIDC RP-initiated logout), and the provider sends the person back to Calomir's sign-in page. The browser then isn't signed straight back in.
  - **Authentik:** the provider's **Invalidation flow** decides what that does. Authentik's default provider invalidation flow ends only the Calomir session and keeps you signed in to Authentik. Choose `default-invalidation-flow` (or another flow with a **User Logout** stage) to sign out of Authentik too.
  - **Keycloak:** signs out of the realm.

## Email and password reset

**Settings → System → Email** (`settings.manage`) sets up how Calomir sends email:
- the SMTP server, port and security (STARTTLS, TLS or none);
- a user name and password (stored encrypted, never shown again);
- the sender;
- **Calomir's address**, which links in emails start with (never taken from the request).

**Send a test email** sends one to your own address. Messages are in each recipient's language.

- **Confirmed addresses.** In **Account → Profile**, a local user sees whether their email address is confirmed and can send themselves a confirmation link. Changing it needs the current password and a confirmation on the new address, and the old address is told. An address an administrator enters is unconfirmed until its owner confirms it.
- **Forgot your password?** Once email is on, the sign-in page offers it to local accounts. A single-use link, valid for one hour, goes to the account's *confirmed* address. The answer is the same whether or not the account exists, and requests are rate-limited. The new password must meet the user's policy, and their other sessions are signed out. Two-factor sign-in stays on; recovery codes remain the way back for a lost device. Single sign-on users reset their password at their provider.
- Every step is audited, without tokens or passwords.

## Recovery

**Signing in with a local account:** open `https://<dashboard>/signin?local`. That address always shows the local sign-in form and never signs you in automatically, so a local account works even while automatic sign-in is on.

It's also the break-glass way in when the identity provider is down. In *Single sign-on only* mode local passwords are turned off for everyone except **administrators**, who can still sign in there with their local password, their two-factor sign-in and their password policy as usual. The audit log marks those sign-ins `breakGlass`.

If the identity provider is down or misconfigured, get a one-time admin link from the host:

```sh
docker exec calomir node dist/server/cli.js recover --base-url https://dashboard.example
# optionally: --user <admin username>
```

The link works once, expires after 15 minutes, and opens a short session: 1 hour by default (`SESSION_RECOVERY_LIFETIME`), never extended. Only someone with a shell on the host can create one. Each link is recorded in the audit log.

## Single-user mode

For a dashboard on a home network with one person, you can skip signing in. It is off by default, and you turn it on in `config.json` only:

```json
{ "version": 1, "singleUser": { "enabled": true, "allowedNetworks": ["192.168.1.0/24"], "acknowledgeRisk": false } }
```

Set it up before setup, and leave the password empty when you create the administrator.

Visitors are signed in automatically as that administrator, but only while all of these hold:
- The identity mode is local.
- There is exactly one user, and it's an enabled, passwordless administrator.
- The client IP is inside `allowedNetworks`. The default is loopback and private ranges.

Adding a second user or a password, or turning on single sign-on, turns it off. A warning is shown until you set `acknowledgeRisk` to `true`.
