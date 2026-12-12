# Groups and permissions

Calomir decides what people can do with **groups**. A group holds **permissions**, **members**, and optionally a stricter **password policy**, and it can **inherit** from other groups. You manage all of this under **Settings → Users & Groups → Groups**.

## Permissions you can grant to a group

| Permission | Shown as | What it allows |
|---|---|---|
| `system.admin` | Full administrator | Everything below, and any permission added later. The built-in **Administrators** group has it. |
| `users.manage` | Manage users | List users; create local accounts; change local users' names and emails; disable or delete users; link and unlink single sign-on accounts; merge a single sign-on user into a local one. Changing a user is limited to users whose permissions the person holds (see below). Also needed to add members to a group from the Groups screen. |
| `users.manage.passwords` | Reset passwords and two-factor sign-in | Set a new password for another user, or turn off their two-factor sign-in. A refinement of Manage users (see below): it comes with it by default and can be removed. |
| `groups.manage` | Manage groups | Create, rename and delete groups; set what they inherit from; grant and revoke permissions; add and remove local members; check why a user has a permission. Limited to permissions the person holds (see below). |
| `settings.manage` | Manage system settings | Choose the identity mode (local accounts, single sign-on, or both); add, edit and remove sign-in providers and their group mappings; set the default and per-group password policies; schedule, switch off and run background jobs (Settings → System → Jobs); set up email (Settings → System → Email); add and remove package repositories (Settings → System → Repositories), which decides whose widgets and themes can be installed from them. |
| `menu.manage` | Manage the menu | Add, edit, reorder and delete menu folders and items, and choose which groups see each item. |
| `menu.status` | See app status | See on menu icons whether each app the viewer has answers (a green badge) or not (red), and choose for themselves whether to show it. Calomir checks each app that has a ping address, from the server. The checks only ask whether the app answers; nothing it sends is kept. |
| `appearance.manage` | Manage appearance | Set the instance name and logo, choose the default theme and mode, and install, replace and remove themes, from files or package repositories. Everyone still picks their own theme and mode (no permission needed). |
| `widgets.manage` | Manage widgets | Upload, approve and remove widget packages, and install them from package repositories; add, edit, reorder and remove the widgets on Home; choose which groups see each widget and which data (for example which Sonarr tags) each group sees; point a widget at a secret by name. It never shows secret values, and a widget can only send a secret to the addresses that secret allows. |
| `secrets.manage` | Manage secrets | Add the secrets widgets use (API keys, logins and addresses), each tested before it's saved, in Settings → Widgets → Secrets or in a widget's settings next to the service; replace and delete them, and choose the addresses each may be sent to. Values are write-only: nobody can read them back, in the interface or the API. |
| `icons.manage` | Manage icons | Upload, replace, rename and delete the instance's own icons (`custom-<name>`, Settings → Appearance → Icons), which menu entries can use. Using an existing icon in a menu entry only needs Manage the menu. |
| `audit.read` | Read the audit log | See who changed what and when, including failed sign-ins. |

**Refinements.** Some permissions refine another one: they're shown indented under it on the Groups screen, only work together with it, and are removed with it. Granting the parent grants its default refinements too, which you can then untick. Reset passwords and two-factor sign-in refines Manage users this way: whoever can reset someone's password can sign in as them, so you may want helpdesk staff to manage accounts without it.

Everything a signed-in user does for their own account (changing their password, setting up two-factor sign-in, choosing their theme) needs no permission.

## You can only give what you hold

Below Full administrator, people can only hand out (or take away) permissions they hold themselves. With Manage groups (and Manage system settings, for provider mappings), they can't:

- **grant or revoke** a permission they don't hold;
- **add or remove a member** of a group, or **add or remove inheritance** from another group, when that group carries a permission they don't hold (counting what it inherits);
- **delete** a group carrying a permission they don't hold;
- **map a sign-in provider's group** to such a group, or remove such a mapping.

With Manage users, they can only change users who hold nothing they don't hold themselves: editing someone's name or email, disabling or deleting them, setting their password or turning off their two-factor sign-in, linking or unlinking a single sign-on account, and merging two users (both count) are all refused for anyone holding more. Otherwise helpdesk staff could link their own sign-in provider account to a Full administrator, or send the administrator's password reset to themselves.

Full administrators hold every permission, so none of this limits them. The Groups screen locks the choices you can't make, and the Users page locks the actions on users who hold more than you (with a note naming what you'd need); the server refuses them anyway.

For example, someone in a group with Manage groups and Manage users can create a "Helpdesk" group with Manage users and add people to it, but can't give anyone Read the audit log, add anyone to or remove anyone from Administrators, make Helpdesk inherit from Administrators, or change, disable or delete a Full administrator.

**There's always a Full administrator.** No change may leave the instance without an enabled user holding Full administrator: removing the last one from Administrators (or the group that makes them one), revoking Full administrator, deleting that group, or disabling or deleting the last such user is refused. Make someone else a Full administrator first. Memberships that come from a sign-in provider change at the provider, so this can't stop the provider from taking them away: keep a local Full administrator too.

## How groups combine

- **Membership.** A user has every permission of every group they're a member of.
- **Inheritance.** If group *Ops* inherits from *Staff*, Ops has all of Staff's permissions as well as its own, and so do Ops members. Inheritance chains (Ops → Staff → Everyone-at-work) and multiple parents are fine. A group can't end up inheriting from itself; the server refuses changes that would create a loop. Each group's page lists what it inherits from and what inherits from it. To see all of it at once, switch the Groups screen to **Outline**: each group is listed under every group it inherits from. A group with several parents appears under each, with its own inheritors shown the first time and later appearances saying where to find them; pointing at it highlights its other places, and you can fold any group's inheritors away. Selecting a group keeps its line lit; from there you can add a group under it, or make it stop inheriting from the group it's listed under. The same rules apply as in the group editor. An older, experimental **Graph** view is available when the server is started with `CALOMIR_EXPERIMENTAL_GROUP_GRAPH=true` (see [Environment variables](environment-variables.md#experiments)). In it, each group appears once, below the groups it inherits from. Selecting a group highlights what it inherits from and what inherits from it, and you can move along the lines with the arrow keys. Administrators are marked as holding everything. Guest isn't drawn, because it takes no part in inheritance.
- **Allow only.** Permissions only add up. Nothing takes a permission away; to remove access, take the user out of the group or the grant off the group.
- **Explain.** *Check a user's access* (in Settings → Users & Groups → Groups) shows the path of groups that gives a user a permission, or says that nothing does.

Changes take effect immediately, on every open dashboard.

## Built-in groups

- **Administrators** has Full administrator. The first account created during setup is a member. The host recovery command (`node dist/server/cli.js recover`) issues its one-time link to a member of this group.
- **Guest** stands for **signed-out visitors**. Whatever you grant Guest (and menu items allowed for Guest) applies only to people who aren't signed in; signed-in users never get it. Guest has no members, can't inherit or be inherited from, can't be mapped from a sign-in provider, and has no password policy. To show something to everyone, allow both Guest and your signed-in groups.

Built-in groups can be renamed but not deleted.

## Members from a sign-in provider

When people sign in with single sign-on, their groups come from the identity provider. Under **Settings → System → Single sign-on**, map provider group names (for example `calomir-ops`) to dashboard groups. Those memberships show as "From sign-in provider", are replaced at every sign-in and session check, and can only be changed at the provider. You can still add the same user to other groups by hand.

## Menu visibility is separate

Menu items aren't permissions. Each item has **allowed groups** and **denied groups** (Settings → Menu): a user sees it if they're in an allowed group and in no denied group, inherited groups included. Hiding a menu item doesn't protect the service behind it.

## Password policies

A password policy has these rules:

| Rule | Meaning |
|---|---|
| Minimum length | Characters as people see them (an emoji counts as one). |
| Uppercase letters, lowercase letters, digits, symbols | How many of each the password needs, at least. Anything that isn't a letter or digit is a symbol, spaces included. |
| Minimum strength | How hard the password is to guess, estimated with zxcvbn: Weak, Fair, Strong or Very strong. Common passwords, dictionary words, names, keyboard patterns, dates and the person's own username and display name all lower the rating. New installs require Fair. |
| Must not contain the username | |
| Require two-factor sign-in | Members must set up an authenticator app. |

**Where policies come from.** The **default policy** (Settings → System → Sign-in) applies to everyone, like a group every user is in. Any group can have its own policy (Settings → Users & Groups → Groups → the group → Password policy). A user's **effective policy** is the **maximum of each rule** across the default policy and every group they belong to, inherited groups included; a yes counts as 1, so if any of their groups requires two-factor sign-in, they need it. For example, with a default of 12 characters and an Administrators policy of 16 characters, 1 symbol and two-factor sign-in, an administrator needs all three while everyone else still needs 12 characters.

**When it's checked.**
- Whenever a password is set: an admin creating or resetting an account, or the user changing it under *Account → Security*. Users see a strength meter as they type.
- **At every sign-in.** If the password no longer meets the user's policy (the policy changed, or they joined a stricter group), they must change it before they can do anything else. Likewise, a user whose policy requires two-factor sign-in must set it up first. The server refuses every other request until then; signing out still works.

Accounts from a sign-in provider follow the provider's own password and two-factor rules. Recovery links and single-user mode aren't held back by these checks.

## See as

To check what someone gets without signing in as them, use **See as a member** on a group (**See as a visitor** on Guest) or **See as** on a user. Home and the menu then show their view, built on the server by the same rules that enforce access, folders, deny rules and inheritance included. The rest of the page follows their permissions too: someone without a Settings permission isn't offered Settings, and the greeting is theirs (a group's member or a visitor gets a nameless one). A banner says whose view it is; **Stop previewing** takes you back to the page you started from. It's read only: nothing can be changed and widgets don't run. Required actions (such as setting up two-factor sign-in) aren't shown. You stay signed in as yourself, and nothing of theirs (sessions, tokens, linked accounts, secrets) is used. You need Manage groups (or Manage users, for a user), and you can only preview views whose permissions you hold yourself. Starting and stopping are audited.
