# Open-Source Module Ideas

A curated list of active, self-hosted open-source projects you can connect to, adapt, or take inspiration from when building your own modules on top of **AIPA**.

Instead of adopting bloated all-in-one subscriptions, pair the API or workflow patterns from any project below with your own broker routes (`/v1/ext/<id>/*`) and SwiftUI module view under `apps/apple/Sources/Features/Modules/`.

## Recommended Building Blocks

| Category | Project | Replaces | Why it fits AIPA |
| :--- | :--- | :--- | :--- |
| **Personal Finance** | [Actual Budget](https://github.com/actualbudget/actual) | YNAB, Mint | Local-first envelope budgeting, E2EE, fast sync, GoCardless / SimpleFIN bank links. |
| **Accounting & Analytics** | [Firefly III](https://github.com/firefly-iii/firefly-iii) | Spreadsheets, Mint | Full double-entry ledger, multi-currency, rules engine, and rich REST API for automation. |
| **Subscriptions** | [Wallos](https://github.com/ellite/Wallos) | Rocket Money | Lightweight recurring bill and subscription tracker with clean renewal alerts. |
| **Tasks & Kanban** | [Vikunja](https://github.com/go-vikunja/vikunja) | Todoist, Jira | Fast Go + REST API tracker with lists, Kanban boards, Gantt views, and priorities. |
| **Notes & Wiki** | [Outline](https://github.com/outline/outline) / [AFFiNE](https://github.com/toeverything/AFFiNE) | Notion, Confluence | Markdown-first team/personal wiki (Outline) or local-first docs + whiteboard (AFFiNE). |
| **Read-It-Later & Bookmarks** | [Karakeep](https://github.com/karakeep-app/karakeep) / [Linkding](https://github.com/sissbruecker/linkding) | Pocket, Raindrop | Save links, PDFs, and screenshots with optional local AI tagging and full-text search. |
| **Documents & OCR** | [Paperless-ngx](https://github.com/paperless-ngx/paperless-ngx) | Evernote, Drive | Automatic PDF/receipt ingestion, OCR search, and tag classification. |
| **Recipes & Meal Planning** | [Mealie](https://github.com/mealie-recipes/mealie) | Recipe apps | URL recipe scraping, weekly meal plans, and synced shopping lists. |
| **Strength & Workouts** | [openGym](https://github.com/DuarteSantos8/openGym) / [wger](https://github.com/wger-project/wger) | Hevy, Strong | Workout logging, rest timers, muscle recovery/fatigue tracking, and CSV imports. |
| **Media & Reading Log** | [Ryot](https://github.com/IgnisDa/ryot) / [Kavita](https://github.com/Kareadita/Kavita) | Goodreads, Trakt | Track books, films, shows, and podcasts (Ryot) or self-host ebooks/manga (Kavita). |
| **Smart Home** | [Home Assistant](https://github.com/home-assistant/core) | Proprietary hubs | Unified local control for lights, climate, sensors, and Wake-on-LAN routines. |

## How to Integrate a Module

1. **Choose the pattern**:
   - **API Bridge (lightest)**: Run the app in Docker on your host machine and expose a narrow broker route under `/v1/ext/<id>/*`.
   - **Native Adaptation**: Borrow the data model and workflows you actually use, and build a focused SwiftUI screen tailored solely to your needs (skipping features you do not care about).
2. **Check licenses**: Projects like `openGym` use **AGPL-3.0** — compatible with AIPA when distributed or hosted as open source, and safe for personal self-hosted use.
3. **Keep it modular**: Isolate new views in `apps/apple/Sources/Features/Modules/`, register them in `ExtensionRegistry.swift`, and guard sensitive modules (finance, health, personal) with `BiometricGateView`.
