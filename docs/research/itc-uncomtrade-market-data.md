# ITC market search: UN Comtrade substitute

Research snapshot: 9 December 2026

## What this report can and cannot answer

Direct access to [ITC Export Potential Map](https://exportpotential.intracen.org/en/)
did not return the interactive results, and [Trade Map](https://www.trademap.org/)
returned a verification page. No login, CAPTCHA, or access control was bypassed.
At the user's request, this report uses the official [UN Comtrade API](https://comtradeapi.un.org/)
as a substitute.

UN Comtrade reports trade by country, not by named importing company. It can show
Egypt's reported export destinations and the largest reporting-country import
markets, but it does not provide ITC's export-potential or unrealized-potential
scores. Accordingly, the import rankings below are a market-size comparison,
not a claim that these are ITC's potential-market rankings or verified buyer
leads.

## Method

- Reference year: 2024; annual HS data, using classification `H6` as returned by
  the API.
- Egypt exports: reporter 818, export flow, ranked by partner-country trade value.
- Import markets: each available reporting country, import flow, ranked by trade
  value. The importer reference list contained 220 active country/territory
  reporter codes; the API returned 147–148 records for each HS4 import query.
- HS6 Trade Map substitutes: 330790 and 340119, queried the same way.
- Unit value per metric ton = reported import value in USD divided by kilograms
  (using the API's kg quantity field where available) multiplied by 1,000.
  This is a customs unit value, not a quoted selling price. It can be affected by
  product mix, freight/valuation basis, and reporting quality.
- The API marks many quantities as estimated. A missing usable kilogram value
  means no unit value is shown; it does not mean zero imports.

Official data sources: [UN Comtrade API](https://comtradeapi.un.org/) and its
[reporter/partner reference list](https://comtradeapi.un.org/files/v1/app/reference/Reporters.json).
The linked query examples show the returned values for the leading rows; the
country rankings were sorted after querying all active reporter/partner codes.

## Egypt's reported export destinations

Top five destinations by 2024 export value. These are country-level trade
destinations, not named companies.

| HS code | Rank | Destination | Export value (USD) |
|---|---:|---|---:|
| 3307 | 1 | Saudi Arabia | 5,537,811 |
| 3307 | 2 | Iraq | 5,238,458 |
| 3307 | 3 | United Arab Emirates | 4,741,750 |
| 3307 | 4 | Jordan | 2,218,693 |
| 3307 | 5 | Türkiye | 1,352,954 |
| 3401 | 1 | Sudan | 25,730,254 |
| 3401 | 2 | Libya | 8,505,780 |
| 3401 | 3 | Saudi Arabia | 5,352,544 |
| 3401 | 4 | Germany | 4,261,592 |
| 3401 | 5 | Türkiye | 2,748,945 |
| 5603 | 1 | Algeria | 23,016,673 |
| 5603 | 2 | Türkiye | 17,214,807 |
| 5603 | 3 | Germany | 15,109,304 |
| 5603 | 4 | United States | 14,902,294 |
| 5603 | 5 | Viet Nam | 7,110,067 |

The API flagged the quantities for these destination rows as estimated. Values
should therefore be treated as directional trade evidence, not audited sales
records.

Examples: [Egypt exports, HS 3307](https://comtradeapi.un.org/public/v1/preview/C/A/HS?reporterCode=818&period=2024&cmdCode=3307&flowCode=X&partnerCode=682%2C368%2C784%2C400%2C792),
[HS 3401](https://comtradeapi.un.org/public/v1/preview/C/A/HS?reporterCode=818&period=2024&cmdCode=3401&flowCode=X&partnerCode=729%2C434%2C682%2C276%2C792),
[HS 5603](https://comtradeapi.un.org/public/v1/preview/C/A/HS?reporterCode=818&period=2024&cmdCode=5603&flowCode=X&partnerCode=12%2C792%2C276%2C842%2C704).

### Requested HS6 codes: Egypt export destinations

| HS code | Rank | Destination | Export value (USD) |
|---|---:|---|---:|
| 330790 | 1 | Jordan | 1,424,994 |
| 330790 | 2 | Saudi Arabia | 896,852 |
| 330790 | 3 | United Arab Emirates | 595,381 |
| 330790 | 4 | Libya | 232,463 |
| 330790 | 5 | Lebanon | 150,679 |
| 340119 | 1 | Sudan | 14,430,225 |
| 340119 | 2 | Saudi Arabia | 575,893 |
| 340119 | 3 | Sao Tome and Principe | 319,646 |
| 340119 | 4 | Yemen | 196,068 |
| 340119 | 5 | Kuwait | 154,273 |

Examples: [Egypt exports, HS 330790](https://comtradeapi.un.org/public/v1/preview/C/A/HS?reporterCode=818&period=2024&cmdCode=330790&flowCode=X&partnerCode=400%2C682%2C784%2C434%2C422),
[HS 340119](https://comtradeapi.un.org/public/v1/preview/C/A/HS?reporterCode=818&period=2024&cmdCode=340119&flowCode=X&partnerCode=729%2C682%2C678%2C887%2C414).

## Largest import markets and indicative unit values

### HS 330790

| Rank | Importing country | 2024 imports (USD) | Indicative USD/ton |
|---:|---|---:|---:|
| 1 | Japan | 341,307,459 | 6,894.14 |
| 2 | Germany | 270,324,915 | 7,816.09 |
| 3 | United States | 226,465,219 | 9,562.76 |
| 4 | China | 218,907,865 | 11,097.52 |
| 5 | France | 203,897,584 | 7,839.42 |
| 6 | United Kingdom | 185,099,044 | 5,386.98 |
| 7 | Canada | 181,529,462 | 11,497.01 |
| 8 | Netherlands | 101,839,773 | 8,490.09 |
| 9 | Italy | 95,947,653 | 8,052.03 |
| 10 | Spain | 81,786,186 | 7,552.30 |

### HS 340119

| Rank | Importing country | 2024 imports (USD) | Indicative USD/ton |
|---:|---|---:|---:|
| 1 | United States | 429,661,866 | 1,973.12 |
| 2 | India | 136,765,339 | 1,742.86 |
| 3 | Australia | 103,755,527 | 2,484.16 |
| 4 | Japan | 93,868,320 | 2,202.66 |
| 5 | Germany | 91,733,859 | 2,101.80 |
| 6 | France | 85,490,947 | 2,458.02 |
| 7 | United Kingdom | 75,179,837 | 2,272.23 |
| 8 | Netherlands | 72,791,623 | 2,050.59 |
| 9 | Canada | 60,329,890 | 3,327.27 |
| 10 | Chile | 49,150,625 | 1,151.95 |

Examples: [HS 330790 import query](https://comtradeapi.un.org/public/v1/preview/C/A/HS?reporterCode=392%2C276%2C842%2C156%2C251%2C826%2C124%2C528%2C380%2C724&period=2024&cmdCode=330790&flowCode=M&partnerCode=0),
[HS 340119 import query](https://comtradeapi.un.org/public/v1/preview/C/A/HS?reporterCode=842%2C699%2C36%2C392%2C276%2C251%2C826%2C528%2C124%2C152&period=2024&cmdCode=340119&flowCode=M&partnerCode=0).

### HS4 codes requested for Export Potential Map

These are leading global import markets by value, provided as a demand
comparison only. They are not ITC export-potential scores.

| HS code | Top five importing markets by 2024 value |
|---|---|
| 3307 | United States ($1,398.7m), Germany ($1,008.6m), United Kingdom ($712.2m), Japan ($664.9m), France ($630.6m) |
| 3401 | United States ($1,943.8m), China ($1,113.2m), Germany ($972.8m), Canada ($743.4m), France ($623.0m) |
| 5603 | United States ($2,067.7m), Germany ($1,220.4m), China ($816.3m), Japan ($711.9m), Italy ($639.7m) |

Some HS4 import records did not have a usable reported kilogram quantity; no
unit value is inferred for those records. The API also flagged many quantities
as estimated. Examples:
[HS 3307](https://comtradeapi.un.org/public/v1/preview/C/A/HS?reporterCode=842%2C276%2C826%2C392%2C251&period=2024&cmdCode=3307&flowCode=M&partnerCode=0),
[HS 3401](https://comtradeapi.un.org/public/v1/preview/C/A/HS?reporterCode=842%2C156%2C276%2C124%2C251&period=2024&cmdCode=3401&flowCode=M&partnerCode=0),
[HS 5603](https://comtradeapi.un.org/public/v1/preview/C/A/HS?reporterCode=842%2C276%2C156%2C392%2C380&period=2024&cmdCode=5603&flowCode=M&partnerCode=0).

## Commercial interpretation

- Existing Egyptian export routes are strongest in nearby Arab markets for
  HS 3307 and 3401, while HS 5603 also shows material exports to Algeria,
  Türkiye, Germany, and the United States.
- The largest global import markets are not automatically the best targets.
  Compare landed cost, regulatory requirements, product fit, distributor
  margins, and company-specific buyer evidence before prioritizing outreach.
- These HS headings are broad and may include products other than wet wipes.
  Confirm the correct customs classification for each finished product with a
  qualified customs broker before using this analysis for quotations or
  regulatory filings.
- No companies or email addresses were identified, and no contact was made.
  Country-level trade statistics are not a list of importers or consent to
  contact them.

To obtain the exact ITC comparison of actual exports and unrealized export
potential, provide a CSV/XLSX export or screenshots from the signed-in ITC
pages. That would allow the ITC indicators to be reported separately from this
UN Comtrade comparison.
