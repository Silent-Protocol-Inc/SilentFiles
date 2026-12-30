# ADR-012: The first setup is a page that needs a code from the terminal

Status: accepted, December 2026

## Context

The first start printed a password. People had to copy it from a terminal, and then find the settings to choose their own. A page
where the first visitor becomes the owner would be easier, but whoever finds the address first would get the files.

## Decision

- A start without an account, in a terminal, waits for its owner. It prints a code of 128 bits, valid for 15 minutes and once. Only
  the hash is stored.
- The code is typed into the page. It is never part of an address, because addresses end up in histories and logs.
- The page takes a code only when it was opened at a loopback address, or at the one HTTPS address that `SILENTFILES_SETUP` names.
  Headers of a proxy are not believed here.
- A correct code gives the browser a cookie for `/api/setup` only. The account is written once, at the last step, under a lock.
- After that the setup is closed for good. `--reset-sign-in` leaves a mark in the data folder, so it leads to a printed
  password and never to the page.
- A data folder that has other data but no account does not count as new. SilentFiles stops and names the command for a reset.
- Without a terminal, as in Docker and in services, the first start prints a password as before. `SILENTFILES_SETUP=yes` changes that.
- The page can't choose the folder. The person who starts the program does.

## Consequences

- On a server the setup needs a tunnel, or the address of the proxy before the first start. The program prints the command.
- The username is only a label. There is still one owner ([ADR-001](ADR-001-one-program-one-owner.md)), and signing in asks for the
  password.
- The passkey or the authenticator app is set up right after the account exists, with the parts that the settings use.
