# HouseScout

Finds houses to flip or rent out. It reads for-sale, foreclosure and auction listings twice a day, works out what each one could earn, and keeps an eye on the prices of homes you care about. No AI is used to scrape or score.

**Open it: https://tonypeonio.github.io/housescout/**

## Scraping your own areas

The site starts with three example searches in Ohio and nearby states. Change them, add your own and favorite some addresses, then press **Scrape now**. The first time, it asks for the site's password. After that, the browser stays signed in.

| | Reads | Takes |
|---|---|---|
| **Scrape now** | New listings, price changes near the top of each site, and every favorite | 2 to 5 minutes |
| **Full scrape**, and the schedule twice a day | Everything | 10 to 40 minutes |

Scheduled scrapes use the searches last sent with Scrape now, from whichever browser that was. A summary email follows each scrape, with changes to watched homes, the best new homes for each search, price drops, and auctions in the next week. Settings, under Alerts, can turn it off, send it less often or send it somewhere else.

## Setting it up

The repository's owner does this once, on a computer with this folder, [Node](https://nodejs.org) 24 and the [GitHub CLI](https://cli.github.com), signed in:

```
npm install
node cloud/setup.ts
```

It opens a page that asks for two things:

- **A password for the site.** Whoever knows it can start and stop scrapes, without a GitHub account. You press two green buttons on GitHub along the way.
- **A mailbox to send the summaries from.** It needs an app password. For Gmail, [make one here](https://myaccount.google.com/apppasswords); 2-Step Verification has to be on.

Run it again to change either one. Until there is a password, Scrape now opens GitHub instead, and only the owner can start a scrape there.

**How the password works.** GitHub starts a scrape only for someone it knows, so the setup makes a small GitHub app that can run and stop this repository's scrapes. It can't read or change the code or any passwords. The app's key is published in [login.ts](shared/login.ts), locked with the password. Anyone can download the lock and guess, so use the long password the setup suggests or one like it.

## What is public and what isn't

GitHub Pages sites and this repository are public.

| Anyone can see | Only you can see |
|---|---|
| The homes, prices and price history | Your searches and their names |
| Which areas were scraped | Favorites, stages, notes and offers |
| The code | Your costs, corrections and sold comps |

Your side lives in your browser. It doesn't follow you to another device, and clearing site data erases it, so download a backup from **Settings** now and then. The scraper gets its copy encrypted with a key that only the scraper can use. Listing remarks are read for scoring but not republished.

## When it scrapes

At 14:23 and 01:23 UTC, which is 6:23 AM and 5:23 PM Pacific in winter and an hour later in summer. GitHub often starts these 5 to 30 minutes late. To change the times, edit the two `cron` lines in [scrape.yml](.github/workflows/scrape.yml) and `TIMES_UTC` in [plan.ts](shared/plan.ts).

## Where homes come from

| Source | What it has |
|---|---|
| Coldwell Banker, Weichert | Broker listings from the local MLS |
| HomePath, HomeSteps, VRM | Homes owned by Fannie Mae, Freddie Mac and the VA |
| Xome, Hubzu, ServiceLink | Foreclosure and bank-owned auctions |
| Craigslist | For sale by owner |
| Census, FEMA, Zillow Research, Freddie Mac | Boundaries, flood zones, ZIP values and rents, mortgage rates |

The scraper says who it is, follows each site's robots.txt, reads one page at a time, and stops when a site says no. Zillow, Redfin, Realtor.com and some others don't allow scraping, so they aren't read.

**Sold prices are the weak spot.** No free source allows them to be scraped. After-repair value is estimated from renovated homes on the market nearby, less 3%, with ZIP averages as a fallback. Add real sold comps on a home's page and they are used too. Treat every number as a starting point and check it before you make an offer.

## Running it on your own computer

This version keeps everything on your computer and adds a schedule you can change in the app, single-home price checks and optional RentCast data. It only scrapes while it is running.

Install [Node.js](https://nodejs.org) 24 or newer, download this repository, and double-click `HouseScout.bat`. On Mac or Linux:

```
npm ci
npm run build
npm start
```

Then open http://localhost:4310. To start it with Windows, press Win+R, type `shell:startup`, and put a shortcut to `HouseScout.bat` in that folder.

It only answers this computer. To open it to other devices on your network, set `HOST=0.0.0.0` and `HOUSESCOUT_PASSWORD` to at least 8 characters.

## Working on the code

| Folder | What's in it |
|---|---|
| `server/sources` | One file per kind of listing site |
| `server/lib` | Matching, scoring, comps, alerts, storage |
| `server/cloud.ts` | The scrape that runs on GitHub |
| `web/src` | The site |
| `web/src/cloud` | What lets the site run without a server on GitHub Pages |
| `cloud/plan.json` | The starter searches |
| `cloud/new-key.ts` | Makes the key that keeps your searches private |
| `cloud/setup.ts` | Sets the site's password and the mailbox for summaries |

If you copy this repository, run `node cloud/new-key.ts | gh secret set HOUSESCOUT_KEY` once and commit `shared/key.ts`, so your copy has a key of its own. Then run the setup above.

`npm test` runs the tests, `npm run typecheck` checks types, and `npm run build:pages` builds the hosted site.
