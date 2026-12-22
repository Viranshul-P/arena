# Security policy

Arena runs code written by strangers, so security reports matter a lot here.

## Reporting a problem

Please **do not open a public issue**. Use **Security → Report a vulnerability** on this repository. We aim to reply within 3 days.

We especially want to hear about:

- a bot that reaches the network, files, the page, or another bot;
- a bot that uses more memory or time than its limits allow, or freezes the page or the runner;
- a bot that makes the same seed end differently on two machines;
- a way to read another player's code, sign in as someone else, or submit in their name;
- a way to get false results past the upload step.

Test on your own computer. Everything runs locally, so there is no need to try this on a public site.

## Rules we hold ourselves to

1. Bots only run inside QuickJS. Never `eval`, `new Function` or Node's `vm`. Lint checks this.
2. A bot gets no function from outside except `console.log`, which only collects text.
3. The program that runs bots never holds a token. A separate step checks and uploads its results.
4. Replays and results are data from strangers. They are checked by playing them again.
5. The Worker never runs a bot.

## Known limits

- The upload step proves that a match follows the rules, not that a bot really chose those moves. See [hosting](docs/hosting.md#running-the-ladder).
- A challenge link holds your bot's code, and everyone with the link can read it. The page says so.
