<p align="center">
  <img src="icon.svg" width="88" height="88" alt="UK TV icon: a television with an antenna">
</p>

<h1 align="center">Hert's UK TV</h1>

<p align="center">UK-made shows streaming right now on BBC iPlayer, ITVX, Channel 4 and U&Dave, for Stremio. Sorted by genre, updated every week.</p>

<p align="center">
  <a href="https://web.stremio.com/#/addons?addon=https%3A%2F%2Fhertn.github.io%2Fuk-tv-list%2Fmanifest.json"><img src="https://img.shields.io/badge/install-in%20Stremio-7b5cf0?style=flat&amp;labelColor=15181e" alt="Install in Stremio"></a>
  <a href="https://ko-fi.com/hertn"><img src="https://img.shields.io/badge/support-%E2%9D%A4%20Ko--fi-ff5e5b?style=flat&amp;labelColor=15181e&amp;logo=kofi&amp;logoColor=white" alt="Support on Ko-fi"></a>
</p>

## Install

Press **Install in Stremio** above, or open **Addons** in Stremio and paste this link into the search bar:

```
https://hertn.github.io/uk-tv-list/manifest.json
```

## Use

Open **Discover**, choose **Series**, then pick a catalog from the dropdown: **BBC iPlayer**, **ITVX**, **Channel 4** or **U&Dave**. Each one has a genre filter (Crime & Mystery, Drama, Comedy, Soaps, Sci-Fi & Fantasy, Documentary, Reality & Lifestyle, Talk & Panel, Kids & Animation, Action & Adventure, War & History). From mid-November to 6 January there is also a **Christmas** genre at the top: one tile per show, and opening it lists only that show's Christmas episodes (named Christmas, specials shown 24-26 December, and the platform's own Christmas picks), and Christmas films sit apart under **Movies** (same catalog names, genre Christmas). BBC iPlayer and U&Dave follow the platform's own Christmas page; ITVX and Channel 4 (no Christmas page a script can read) use every show on the service. To browse them by type, pick the **Christmas** catalog in the same dropdown: the Christmas shows of all the services together, each once, under Comedy, Drama & Soaps, Entertainment, Documentaries, Food & Lifestyle or Kids. BBC iPlayer and Channel 4 shows are filed the way those services file them, the rest by TMDB genre. After the update that added this, remove the addon in Stremio and install it again once, so Stremio knows it serves these show pages.

Posters, descriptions and episodes come from Stremio's built-in Cinemeta and your own stream addons. This addon only lists the shows.

## How it stays up to date

A GitHub Action runs every Monday. For BBC iPlayer, Channel 4 and U&Dave it reads each service's own A-Z / all-shows pages; for ITVX it asks [TMDB](https://www.themoviedb.org) which UK-made shows ITVX carries. UK-made shows are matched to their IMDb ids through TMDB, and the catalog files are rewritten. Stremio picks up the changes on its own.

ITVX availability comes from TMDB (powered by JustWatch) and can lag behind the service or occasionally be wrong. This product uses the TMDB API but is not endorsed or certified by TMDB.

## Support

Hert's UK TV is free, with no ads and no tracking. If you like it, you can buy me a coffee on [Ko-fi](https://ko-fi.com/hertn).
