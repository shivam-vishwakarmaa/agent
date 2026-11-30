# NexusApply AI

NexusApply runs a local dashboard for finding vacancies and filling applications. Use Node.js 22.13+ or 24 LTS, run `npm ci`, then `npx playwright install chromium` and `npm start`. Open [the dashboard](http://localhost:3000). On Windows the browser can use installed Microsoft Edge if the Playwright Chromium binary is missing.

## From profile to application

1. Upload a text-based PDF and check the extracted contact details in **Profile & Fallbacks**. Save your preferred role, target region and graduation year. An explicit year takes precedence over a year inferred from résumé education.
2. Open **Job Discovery**. The dashboard searches on startup and when you choose **Find matching jobs**. The server reads configured public Greenhouse boards in parallel, then filters published postings by employer location, role and explicit cohort language. For example, Bengaluru and Bangalore match. A graduation window that includes 2028 qualifies. A 2028 internship start date alone does not establish eligibility. Empty results and unavailable boards are shown separately. You can also scan a specific career portal. That scanner only sees the listings and text the page exposes.
3. Select a result to populate the application console with its company, URL, title and description. For a direct posting, the agent tries to extract the description from the page. You can paste it under **Job description for résumé tailoring**, especially for form-only URLs.
4. Launch **Review & Verify** or **Auto**. The agent makes a per-application PDF from the active résumé text, emphasizing matching skills and source achievements. It preserves the source PDF on disk. When no description is available it logs that it is using the original. Open the tailored PDF from the review card.
5. The browser fills supported controls, re-reads their values, and advances through Next and Review pages. If required information is missing or the portal stays on the same step, complete the field in the browser and choose **Recheck this step**. The default review mode also asks for approval before final submission. Auto mode submits when the recognized form is ready. A recognized visible employer receipt marks the application completed. Otherwise, check the portal before retrying an unconfirmed submission.

## Architecture

| Component | Responsibility |
| --- | --- |
| Dashboard and Express API (`src/public`, `src/server.js`) | Save profiles, search for roles, start one application at a time, and poll its status. |
| Profile and résumé parser (`src/state/sessionStore.js`, `src/parsers/resumeParser.js`) | Extract PDF text, store candidate preferences, track uploaded PDFs and the active résumé, and persist application events. Gemini can help structure uploaded text when configured. |
| Discovery and matching (`src/ai/jobFinder.js`, `jobMatcher.js`, `queryNormalizer.js`) | Fetch published board listings, normalize the role query, enforce location and cohort filters, and rank surviving roles by matching skills. Scores are ranking heuristics. |
| Résumé tailoring (`src/parsers/tailoredResume.js`) | Read the original PDF, select relevant text using the job description, and render a separate PDF in an isolated browser context. A complex original layout is converted to text. |
| Application runner (`src/automation/applicationOrchestrator.js`, `browser.js`) | Navigate the employer site, handle multi-step forms, pause for missing answers or authentication, and record the final outcome. |
| Field extraction and answers (`src/parsers/domMinifier.js`, `src/automation/formFiller.js`, `src/ai/screenerQnA.js`) | Map visible controls to profile facts. For certain narrative questions Gemini can select a verbatim résumé excerpt. Unknown required answers go to the candidate. |
| Local storage | Profiles, résumés and sessions live under `data/`. Step images live under `screenshots/`. Candidate information goes to the employer during form filling and to Gemini for configured AI features. |

## Configuration and verification

Set `JOB_BOARDS` in `.env` to a comma-separated list of Greenhouse board tokens. The defaults cover Razorpay, Stripe, Databricks and Cloudflare. The manual portal scanner uses Playwright. Keep `HEADLESS=false` for interactive handoffs. `GEMINI_API_KEYS` is optional for board search, PDF tailoring and standard field filling.

Run `npm test` for eligibility, discovery and a browser-based application fixture with a synthetic résumé. The fixture intercepts the employer URL locally and exercises upload, missing information, review and confirmation.
