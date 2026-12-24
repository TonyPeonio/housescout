# HouseScout

Finds houses to flip or rent out. It reads for-sale, foreclosure and auction listings twice a day, works out what each one could earn, and keeps an eye on the prices of homes you care about. No AI is used to scrape or score.

**Open it: https://tonypeonio.github.io/housescout/**

## Setting it up for your own areas

The site starts with three example searches in Ohio and nearby states. You can filter those listings right away. To have your own areas and addresses scraped, connect the site to GitHub once:

1. Open **Settings** on the site and follow the link to create a GitHub token. Limit it to this repository, with **Actions** and **Secrets** set to "Read and write".
2. Paste it into the box on the same page.

After that, "Scrape now" works from the site, and every change to your searches, favorites and costs reaches the scraper by itself. Without a token, you can still start a scrape from the [Actions page](https://github.com/TonyPeonio/housescout/actions/workflows/scrape.yml) with "Run workflow".

## What is public and what isn't

GitHub Pages sites and this repository are public.

| Anyone can see | Only you can see |
|---|---|
| The homes, prices and price history | Your searches and their names |
| Which areas were scraped | Favorites, stages, notes and offers |
| The code | Your costs, corrections and sold comps |

Your side lives in your browser. It doesn't follow you to another device, and clearing site data erases it, so download a backup from **Settings** now and then. The scraper gets its copy as an encrypted repository secret. Listing remarks are read for scoring but not republished.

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

This version keeps everything on your computer and adds email alerts, a schedule you can change in the app, single-home price checks and optional RentCast data. It only scrapes while it is running.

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

`npm test` runs the tests, `npm run typecheck` checks types, and `npm run build:pages` builds the hosted site.
