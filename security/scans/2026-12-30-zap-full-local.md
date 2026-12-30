# ZAP full (active) scan, local preview, 30 Dec 2026 (8.1a)

Target: a local production build (`vp preview`, node-server preset) at `http://host.docker.internal:4173`, pointed at a throwaway Neon branch made from `dev`, with the mock Kerbie model, Turnstile test keys and no Resend key. Steps: [zap-full-local.md](../zap-full-local.md). ZAP 2.17.1, image pinned by digest, rules `.zap/rules.tsv`. 93 endpoints; 0 high alerts.

## Triage

| Alert (rule)                                                                                                  | Risk   | Outcome                                                                                                                                                                                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Absence of Anti-CSRF Tokens (10202)                                                                           | Medium | Already reviewed in 8.1a (ASVS V3.5): the auth forms post through Better Auth, which checks Origin against trustedOrigins; cookies are SameSite=Lax. Ignored in rules.tsv.                                                                                                                                   |
| Anti-CSRF Tokens Check (20012)                                                                                | Medium | The active-scan twin of 10202 on the same four auth forms. Same reasoning; added to rules.tsv.                                                                                                                                                                                                               |
| HTTP Only Site (10106)                                                                                        | Medium | Only true of the local preview. Staging and production serve HTTPS only, with HSTS preload. Added to rules.tsv.                                                                                                                                                                                              |
| Cross-Origin-Opener / Resource / Embedder-Policy (90004)                                                      | Low    | Already finding **F-003**.                                                                                                                                                                                                                                                                                   |
| X-Content-Type-Options Header Missing (10021)                                                                 | Low    | Preview only: `vp preview` doesn't apply the Nitro route rules that set the static headers. Production sends `X-Content-Type-Options: nosniff` on pages, assets and 404s (checked 30 Dec 2026, and in `2026-12-23-headers-production.txt`). Not ignored, so the staging baseline still catches a regression. |
| Permissions Policy Header Not Set (10063)                                                                     | Low    | Preview only, as for 10021.                                                                                                                                                                                                                                                                                  |
| User Controllable HTML Element Attribute (10031)                                                              | Info   | `type`, `tag` (already reviewed) and now `postcode`, the quote start form's prefill value. React escapes attribute values. Note widened in rules.tsv.                                                                                                                                                        |
| GET for POST (10058)                                                                                          | Info   | ZAP resent the auth forms as GET with the fields in the query string; the routes render the page and don't sign in. The forms post. No finding.                                                                                                                                                              |
| Authentication Request Identified (10111), Non-Storable / Storable Content (10049), User Agent Fuzzer (10104) | Info   | Informational.                                                                                                                                                                                                                                                                                               |

No new findings. Report checked for personal data: the only address is ZAP's own `zaproxy@example.com`, with ZAP's test password `ZAP`.

---

# ZAP Scanning Report

ZAP by [Checkmarx](https://checkmarx.com/).

## Summary of Alerts

| Risk Level    | Number of Alerts |
| ------------- | ---------------- |
| High          | 0                |
| Medium        | 3                |
| Low           | 5                |
| Informational | 6                |

## Insights

| Level | Reason        | Site                              | Description                                                        | Statistic |
| ----- | ------------- | --------------------------------- | ------------------------------------------------------------------ | --------- |
| Low   | Warning       |                                   | ZAP errors logged - see the zap.log file for details               | 2         |
| Low   | Warning       |                                   | ZAP warnings logged - see the zap.log file for details             | 41        |
| Low   | Exceeded High | http://host.docker.internal:4173  | Percentage of slow responses                                       | 50 %      |
| Info  | Informational |                                   | Percentage of network failures                                     | 1 %       |
| Info  | Informational | http://host.docker.internal:4173  | Percentage of responses with status code 2xx                       | 68 %      |
| Info  | Informational | http://host.docker.internal:4173  | Percentage of responses with status code 3xx                       | 5 %       |
| Info  | Exceeded Low  | http://host.docker.internal:4173  | Percentage of responses with status code 4xx                       | 25 %      |
| Info  | Informational | http://host.docker.internal:4173  | Percentage of endpoints with content type font/woff2               | 2 %       |
| Info  | Informational | http://host.docker.internal:4173  | Percentage of endpoints with content type image/jpeg               | 2 %       |
| Info  | Informational | http://host.docker.internal:4173  | Percentage of endpoints with content type image/png                | 2 %       |
| Info  | Informational | http://host.docker.internal:4173  | Percentage of endpoints with content type image/vnd.microsoft.icon | 1 %       |
| Info  | Informational | http://host.docker.internal:4173  | Percentage of endpoints with content type text/css                 | 4 %       |
| Info  | Informational | http://host.docker.internal:4173  | Percentage of endpoints with content type text/html                | 44 %      |
| Info  | Informational | http://host.docker.internal:4173  | Percentage of endpoints with content type text/javascript          | 35 %      |
| Info  | Informational | http://host.docker.internal:4173  | Percentage of endpoints with method GET                            | 95 %      |
| Info  | Informational | http://host.docker.internal:4173  | Percentage of endpoints with method POST                           | 4 %       |
| Info  | Informational | http://host.docker.internal:4173  | Count of total endpoints                                           | 93        |
| Info  | Informational | https://host.docker.internal:4173 | Percentage of endpoints with method GET                            | 100 %     |
| Info  | Informational | https://host.docker.internal:4173 | Count of total endpoints                                           | 1         |

## Alerts

| Name                                                     | Risk Level    | Number of Instances |
| -------------------------------------------------------- | ------------- | ------------------- |
| Absence of Anti-CSRF Tokens                              | Medium        | Systemic            |
| Anti-CSRF Tokens Check                                   | Medium        | 4                   |
| HTTP Only Site                                           | Medium        | 1                   |
| Cross-Origin-Embedder-Policy Header Missing or Invalid   | Low           | 3                   |
| Cross-Origin-Opener-Policy Header Missing or Invalid     | Low           | 3                   |
| Cross-Origin-Resource-Policy Header Missing or Invalid   | Low           | Systemic            |
| Permissions Policy Header Not Set                        | Low           | Systemic            |
| X-Content-Type-Options Header Missing                    | Low           | Systemic            |
| Authentication Request Identified                        | Informational | 2                   |
| GET for POST                                             | Informational | 3                   |
| Non-Storable Content                                     | Informational | 3                   |
| Storable and Cacheable Content                           | Informational | Systemic            |
| User Agent Fuzzer                                        | Informational | Systemic            |
| User Controllable HTML Element Attribute (Potential XSS) | Informational | 4                   |

## Alert Detail

### [ Absence of Anti-CSRF Tokens ](https://www.zaproxy.org/docs/alerts/10202/)

##### Medium (Low)

### Description

No Anti-CSRF tokens were found in a HTML submission form.
A cross-site request forgery is an attack that involves forcing a victim to send an HTTP request to a target destination without their knowledge or intent in order to perform an action as the victim. The underlying cause is application functionality using predictable URL/form actions in a repeatable way. The nature of the attack is that CSRF exploits the trust that a web site has for a user. By contrast, cross-site scripting (XSS) exploits the trust that a user has for a web site. Like XSS, CSRF attacks are not necessarily cross-site, but they can be. Cross-site request forgery is also known as CSRF, XSRF, one-click attack, session riding, confused deputy, and sea surf.

CSRF attacks are effective in a number of situations, including: * The victim has an active session on the target site. * The victim is authenticated via HTTP auth on the target site. * The victim is on the same local network as the target site.

CSRF has primarily been used to perform an action against a target site using the victim's privileges, but recent techniques have been discovered to disclose information by gaining access to the response. The risk of information disclosure is dramatically increased when the target site is vulnerable to XSS, because XSS can be used as a platform for CSRF, allowing the attack to operate within the bounds of the same-origin policy.

- URL: http://host.docker.internal:4173/forgot-password
  - Node Name: `http://host.docker.internal:4173/forgot-password`
  - Method: `GET`
  - Parameter: ``
  - Attack: ``
  - Evidence: `<form class="auth__form" noValidate="" method="post">`
  - Other Info: `No known Anti-CSRF token [anticsrf, CSRFToken, __RequestVerificationToken, csrfmiddlewaretoken, authenticity_token, OWASP_CSRFTOKEN, anoncsrf, csrf_token, _csrf, _csrfSecret, __csrf_magic, CSRF, _token, _csrf_token, _csrfToken] was found in the following HTML form: [Form 1: "_R_58laq_" ].`
- URL: http://host.docker.internal:4173/login
  - Node Name: `http://host.docker.internal:4173/login`
  - Method: `GET`
  - Parameter: ``
  - Attack: ``
  - Evidence: `<form class="auth__form" noValidate="" method="post">`
  - Other Info: `No known Anti-CSRF token [anticsrf, CSRFToken, __RequestVerificationToken, csrfmiddlewaretoken, authenticity_token, OWASP_CSRFTOKEN, anoncsrf, csrf_token, _csrf, _csrfSecret, __csrf_magic, CSRF, _token, _csrf_token, _csrfToken] was found in the following HTML form: [Form 1: "_R_1b8laq_" "_R_98laq_" "remember" ].`
- URL: http://host.docker.internal:4173/login%3Fredirect=%252Faccount%252Fclaims
  - Node Name: `http://host.docker.internal:4173/login (redirect)`
  - Method: `GET`
  - Parameter: ``
  - Attack: ``
  - Evidence: `<form class="auth__form" noValidate="" method="post">`
  - Other Info: `No known Anti-CSRF token [anticsrf, CSRFToken, __RequestVerificationToken, csrfmiddlewaretoken, authenticity_token, OWASP_CSRFTOKEN, anoncsrf, csrf_token, _csrf, _csrfSecret, __csrf_magic, CSRF, _token, _csrf_token, _csrfToken] was found in the following HTML form: [Form 1: "_R_1b8laq_" "_R_98laq_" "remember" ].`
- URL: http://host.docker.internal:4173/signup
  - Node Name: `http://host.docker.internal:4173/signup`
  - Method: `GET`
  - Parameter: ``
  - Attack: ``
  - Evidence: `<form class="auth__form" noValidate="" method="post">`
  - Other Info: `No known Anti-CSRF token [anticsrf, CSRFToken, __RequestVerificationToken, csrfmiddlewaretoken, authenticity_token, OWASP_CSRFTOKEN, anoncsrf, csrf_token, _csrf, _csrfSecret, __csrf_magic, CSRF, _token, _csrf_token, _csrfToken] was found in the following HTML form: [Form 1: "_R_b8laq_" "_R_d8laq_" "acceptTerms" "signup-password" ].`
- URL: http://host.docker.internal:4173/forgot-password
  - Node Name: `http://host.docker.internal:4173/forgot-password ()(email)`
  - Method: `POST`
  - Parameter: ``
  - Attack: ``
  - Evidence: `<form class="auth__form" noValidate="" method="post">`
  - Other Info: `No known Anti-CSRF token [anticsrf, CSRFToken, __RequestVerificationToken, csrfmiddlewaretoken, authenticity_token, OWASP_CSRFTOKEN, anoncsrf, csrf_token, _csrf, _csrfSecret, __csrf_magic, CSRF, _token, _csrf_token, _csrfToken] was found in the following HTML form: [Form 1: "_R_58laq_" ].`

Instances: Systemic

### Solution

Phase: Architecture and Design
Use a vetted library or framework that does not allow this weakness to occur or provides constructs that make this weakness easier to avoid.
For example, use anti-CSRF packages such as the OWASP CSRFGuard.

Phase: Implementation
Ensure that your application is free of cross-site scripting issues, because most CSRF defenses can be bypassed using attacker-controlled script.

Phase: Architecture and Design
Generate a unique nonce for each form, place the nonce into the form, and verify the nonce upon receipt of the form. Be sure that the nonce is not predictable (CWE-330).
Note that this can be bypassed using XSS.

Identify especially dangerous operations. When the user performs a dangerous operation, send a separate confirmation request to ensure that the user intended to perform that operation.
Note that this can be bypassed using XSS.

Use the ESAPI Session Management control.
This control includes a component for CSRF.

Do not use the GET method for any request that triggers a state change.

Phase: Implementation
Check the HTTP Referer header to see if the request originated from an expected page. This could break legitimate functionality, because users or proxies may have disabled sending the Referer for privacy reasons.

### Reference

- [ https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html ](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html)
- [ https://cwe.mitre.org/data/definitions/352.html ](https://cwe.mitre.org/data/definitions/352.html)

#### CWE Id: [ 352 ](https://cwe.mitre.org/data/definitions/352.html)

#### WASC Id: 9

#### Source ID: 3

### [ Anti-CSRF Tokens Check ](https://www.zaproxy.org/docs/alerts/20012/)

##### Medium (Medium)

### Description

A cross-site request forgery is an attack that involves forcing a victim to send an HTTP request to a target destination without their knowledge or intent in order to perform an action as the victim. The underlying cause is application functionality using predictable URL/form actions in a repeatable way. The nature of the attack is that CSRF exploits the trust that a web site has for a user. By contrast, cross-site scripting (XSS) exploits the trust that a user has for a web site. Like XSS, CSRF attacks are not necessarily cross-site, but they can be. Cross-site request forgery is also known as CSRF, XSRF, one-click attack, session riding, confused deputy, and sea surf.

CSRF attacks are effective in a number of situations, including: * The victim has an active session on the target site. * The victim is authenticated via HTTP auth on the target site. * The victim is on the same local network as the target site.

CSRF has primarily been used to perform an action against a target site using the victim's privileges, but recent techniques have been discovered to disclose information by gaining access to the response. The risk of information disclosure is dramatically increased when the target site is vulnerable to XSS, because XSS can be used as a platform for CSRF, allowing the attack to operate within the bounds of the same-origin policy.

- URL: http://host.docker.internal:4173/forgot-password
  - Node Name: `http://host.docker.internal:4173/forgot-password ()(email)`
  - Method: `POST`
  - Parameter: ``
  - Attack: ``
  - Evidence: `<form class="auth__form" noValidate="" method="post">`
  - Other Info: ``
- URL: http://host.docker.internal:4173/login
  - Node Name: `http://host.docker.internal:4173/login ()(email,password,remember)`
  - Method: `POST`
  - Parameter: ``
  - Attack: ``
  - Evidence: `<form class="auth__form" noValidate="" method="post">`
  - Other Info: ``
- URL: http://host.docker.internal:4173/login%3Fredirect=%252Fquote%252Fretrieve
  - Node Name: `http://host.docker.internal:4173/login (redirect)(email,password,remember)`
  - Method: `POST`
  - Parameter: ``
  - Attack: ``
  - Evidence: `<form class="auth__form" noValidate="" method="post">`
  - Other Info: ``
- URL: http://host.docker.internal:4173/signup
  - Node Name: `http://host.docker.internal:4173/signup ()(acceptTerms,email,name,password)`
  - Method: `POST`
  - Parameter: ``
  - Attack: ``
  - Evidence: `<form class="auth__form" noValidate="" method="post">`
  - Other Info: ``

Instances: 4

### Solution

Phase: Architecture and Design
Use a vetted library or framework that does not allow this weakness to occur or provides constructs that make this weakness easier to avoid.
For example, use anti-CSRF packages such as the OWASP CSRFGuard.

Phase: Implementation
Ensure that your application is free of cross-site scripting issues, because most CSRF defenses can be bypassed using attacker-controlled script.

Phase: Architecture and Design
Generate a unique nonce for each form, place the nonce into the form, and verify the nonce upon receipt of the form. Be sure that the nonce is not predictable (CWE-330).
Note that this can be bypassed using XSS.

Identify especially dangerous operations. When the user performs a dangerous operation, send a separate confirmation request to ensure that the user intended to perform that operation.
Note that this can be bypassed using XSS.

Use the ESAPI Session Management control.
This control includes a component for CSRF.

Do not use the GET method for any request that triggers a state change.

Phase: Implementation
Check the HTTP Referer header to see if the request originated from an expected page. This could break legitimate functionality, because users or proxies may have disabled sending the Referer for privacy reasons.

### Reference

- [ https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html ](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html)
- [ https://cwe.mitre.org/data/definitions/352.html ](https://cwe.mitre.org/data/definitions/352.html)

#### CWE Id: [ 352 ](https://cwe.mitre.org/data/definitions/352.html)

#### WASC Id: 9

#### Source ID: 1

### [ HTTP Only Site ](https://www.zaproxy.org/docs/alerts/10106/)

##### Medium (Medium)

### Description

The site is only served under HTTP and not HTTPS.

- URL: http://host.docker.internal:4173/
  - Node Name: `https://host.docker.internal:4173/`
  - Method: `GET`
  - Parameter: ``
  - Attack: ``
  - Evidence: ``
  - Other Info: `Failed to connect.
    ZAP attempted to connect via: https://host.docker.internal:4173/`

Instances: 1

### Solution

Configure your web or application server to use SSL (https).

### Reference

- [ https://cheatsheetseries.owasp.org/cheatsheets/Transport_Layer_Protection_Cheat_Sheet.html ](https://cheatsheetseries.owasp.org/cheatsheets/Transport_Layer_Protection_Cheat_Sheet.html)
- [ https://letsencrypt.org/ ](https://letsencrypt.org/)

#### CWE Id: [ 311 ](https://cwe.mitre.org/data/definitions/311.html)

#### WASC Id: 4

#### Source ID: 1

### [ Cross-Origin-Embedder-Policy Header Missing or Invalid ](https://www.zaproxy.org/docs/alerts/90004/)

##### Low (Medium)

### Description

Cross-Origin-Embedder-Policy header is a response header that prevents a document from loading any cross-origin resources that don't explicitly grant the document permission (using CORP or CORS).

- URL: http://host.docker.internal:4173/
  - Node Name: `http://host.docker.internal:4173/`
  - Method: `GET`
  - Parameter: `Cross-Origin-Embedder-Policy`
  - Attack: ``
  - Evidence: ``
  - Other Info: ``
- URL: http://host.docker.internal:4173/login
  - Node Name: `http://host.docker.internal:4173/login`
  - Method: `GET`
  - Parameter: `Cross-Origin-Embedder-Policy`
  - Attack: ``
  - Evidence: ``
  - Other Info: ``
- URL: http://host.docker.internal:4173/privacy
  - Node Name: `http://host.docker.internal:4173/privacy`
  - Method: `GET`
  - Parameter: `Cross-Origin-Embedder-Policy`
  - Attack: ``
  - Evidence: ``
  - Other Info: ``

Instances: 3

### Solution

Ensure that the application/web server sets the Cross-Origin-Embedder-Policy header appropriately, and that it sets the Cross-Origin-Embedder-Policy header to 'require-corp' for documents.
If possible, ensure that the end user uses a standards-compliant and modern web browser that supports the Cross-Origin-Embedder-Policy header (https://caniuse.com/mdn-http_headers_cross-origin-embedder-policy).

### Reference

- [ https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Cross-Origin-Embedder-Policy ](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Cross-Origin-Embedder-Policy)

#### CWE Id: [ 693 ](https://cwe.mitre.org/data/definitions/693.html)

#### WASC Id: 14

#### Source ID: 3

### [ Cross-Origin-Opener-Policy Header Missing or Invalid ](https://www.zaproxy.org/docs/alerts/90004/)

##### Low (Medium)

### Description

Cross-Origin-Opener-Policy header is a response header that allows a site to control if others included documents share the same browsing context. Sharing the same browsing context with untrusted documents might lead to data leak.

- URL: http://host.docker.internal:4173/
  - Node Name: `http://host.docker.internal:4173/`
  - Method: `GET`
  - Parameter: `Cross-Origin-Opener-Policy`
  - Attack: ``
  - Evidence: ``
  - Other Info: ``
- URL: http://host.docker.internal:4173/login
  - Node Name: `http://host.docker.internal:4173/login`
  - Method: `GET`
  - Parameter: `Cross-Origin-Opener-Policy`
  - Attack: ``
  - Evidence: ``
  - Other Info: ``
- URL: http://host.docker.internal:4173/privacy
  - Node Name: `http://host.docker.internal:4173/privacy`
  - Method: `GET`
  - Parameter: `Cross-Origin-Opener-Policy`
  - Attack: ``
  - Evidence: ``
  - Other Info: ``

Instances: 3

### Solution

Ensure that the application/web server sets the Cross-Origin-Opener-Policy header appropriately, and that it sets the Cross-Origin-Opener-Policy header to 'same-origin' for documents.
'same-origin-allow-popups' is considered as less secured and should be avoided.
If possible, ensure that the end user uses a standards-compliant and modern web browser that supports the Cross-Origin-Opener-Policy header (https://caniuse.com/mdn-http_headers_cross-origin-opener-policy).

### Reference

- [ https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Cross-Origin-Opener-Policy ](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Cross-Origin-Opener-Policy)

#### CWE Id: [ 693 ](https://cwe.mitre.org/data/definitions/693.html)

#### WASC Id: 14

#### Source ID: 3

### [ Cross-Origin-Resource-Policy Header Missing or Invalid ](https://www.zaproxy.org/docs/alerts/90004/)

##### Low (Medium)

### Description

Cross-Origin-Resource-Policy header is an opt-in header designed to counter side-channels attacks like Spectre. Resource should be specifically set as shareable amongst different origins.

- URL: http://host.docker.internal:4173/
  - Node Name: `http://host.docker.internal:4173/`
  - Method: `GET`
  - Parameter: `Cross-Origin-Resource-Policy`
  - Attack: ``
  - Evidence: ``
  - Other Info: ``
- URL: http://host.docker.internal:4173/assets/index-Q6cMTqJT.css
  - Node Name: `http://host.docker.internal:4173/assets/index-Q6cMTqJT.css`
  - Method: `GET`
  - Parameter: `Cross-Origin-Resource-Policy`
  - Attack: ``
  - Evidence: ``
  - Other Info: ``
- URL: http://host.docker.internal:4173/assets/instrument-sans-latin-wght-normal-BbzFLZTg.woff2
  - Node Name: `http://host.docker.internal:4173/assets/instrument-sans-latin-wght-normal-BbzFLZTg.woff2`
  - Method: `GET`
  - Parameter: `Cross-Origin-Resource-Policy`
  - Attack: ``
  - Evidence: ``
  - Other Info: ``
- URL: http://host.docker.internal:4173/favicon.ico
  - Node Name: `http://host.docker.internal:4173/favicon.ico`
  - Method: `GET`
  - Parameter: `Cross-Origin-Resource-Policy`
  - Attack: ``
  - Evidence: ``
  - Other Info: ``
- URL: http://host.docker.internal:4173/login
  - Node Name: `http://host.docker.internal:4173/login`
  - Method: `GET`
  - Parameter: `Cross-Origin-Resource-Policy`
  - Attack: ``
  - Evidence: ``
  - Other Info: ``

Instances: Systemic

### Solution

Ensure that the application/web server sets the Cross-Origin-Resource-Policy header appropriately, and that it sets the Cross-Origin-Resource-Policy header to 'same-origin' for all web pages.
'same-site' is considered as less secured and should be avoided.
If resources must be shared, set the header to 'cross-origin'.
If possible, ensure that the end user uses a standards-compliant and modern web browser that supports the Cross-Origin-Resource-Policy header (https://caniuse.com/mdn-http_headers_cross-origin-resource-policy).

### Reference

- [ https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Cross-Origin-Embedder-Policy ](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Cross-Origin-Embedder-Policy)

#### CWE Id: [ 693 ](https://cwe.mitre.org/data/definitions/693.html)

#### WASC Id: 14

#### Source ID: 3

### [ Permissions Policy Header Not Set ](https://www.zaproxy.org/docs/alerts/10063/)

##### Low (Medium)

### Description

Permissions Policy Header is an added layer of security that helps to restrict from unauthorized access or usage of browser/client features by web resources. This policy ensures the user privacy by limiting or specifying the features of the browsers can be used by the web resources. Permissions Policy provides a set of standard HTTP headers that allow website owners to limit which features of browsers can be used by the page such as camera, microphone, location, full screen etc.

- URL: http://host.docker.internal:4173/
  - Node Name: `http://host.docker.internal:4173/`
  - Method: `GET`
  - Parameter: ``
  - Attack: ``
  - Evidence: ``
  - Other Info: ``
- URL: http://host.docker.internal:4173/help
  - Node Name: `http://host.docker.internal:4173/help`
  - Method: `GET`
  - Parameter: ``
  - Attack: ``
  - Evidence: ``
  - Other Info: ``
- URL: http://host.docker.internal:4173/insurance/car
  - Node Name: `http://host.docker.internal:4173/insurance/car`
  - Method: `GET`
  - Parameter: ``
  - Attack: ``
  - Evidence: ``
  - Other Info: ``
- URL: http://host.docker.internal:4173/robots.txt
  - Node Name: `http://host.docker.internal:4173/robots.txt`
  - Method: `GET`
  - Parameter: ``
  - Attack: ``
  - Evidence: ``
  - Other Info: ``
- URL: http://host.docker.internal:4173/sitemap.xml
  - Node Name: `http://host.docker.internal:4173/sitemap.xml`
  - Method: `GET`
  - Parameter: ``
  - Attack: ``
  - Evidence: ``
  - Other Info: ``

Instances: Systemic

### Solution

Ensure that your web server, application server, load balancer, etc. is configured to set the Permissions-Policy header.

### Reference

- [ https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Permissions-Policy ](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Permissions-Policy)
- [ https://developer.chrome.com/blog/feature-policy/ ](https://developer.chrome.com/blog/feature-policy/)
- [ https://scotthelme.co.uk/a-new-security-header-feature-policy/ ](https://scotthelme.co.uk/a-new-security-header-feature-policy/)
- [ https://w3c.github.io/webappsec-feature-policy/ ](https://w3c.github.io/webappsec-feature-policy/)
- [ https://www.smashingmagazine.com/2018/12/feature-policy/ ](https://www.smashingmagazine.com/2018/12/feature-policy/)

#### CWE Id: [ 693 ](https://cwe.mitre.org/data/definitions/693.html)

#### WASC Id: 15

#### Source ID: 3

### [ X-Content-Type-Options Header Missing ](https://www.zaproxy.org/docs/alerts/10021/)

##### Low (Medium)

### Description

The Anti-MIME-Sniffing header X-Content-Type-Options was not set to 'nosniff'. This allows older versions of Internet Explorer and Chrome to perform MIME-sniffing on the response body, potentially causing the response body to be interpreted and displayed as a content type other than the declared content type. Current (early 2014) and legacy versions of Firefox will use the declared content type (if one is set), rather than performing MIME-sniffing.

- URL: http://host.docker.internal:4173/
  - Node Name: `http://host.docker.internal:4173/`
  - Method: `GET`
  - Parameter: `x-content-type-options`
  - Attack: ``
  - Evidence: ``
  - Other Info: `This issue still applies to error type pages (401, 403, 500, etc.) as those pages are often still affected by injection issues, in which case there is still concern for browsers sniffing pages away from their actual content type.
    At "High" threshold this scan rule will not alert on client or server error responses.`
- URL: http://host.docker.internal:4173/assets/index-Q6cMTqJT.css
  - Node Name: `http://host.docker.internal:4173/assets/index-Q6cMTqJT.css`
  - Method: `GET`
  - Parameter: `x-content-type-options`
  - Attack: ``
  - Evidence: ``
  - Other Info: `This issue still applies to error type pages (401, 403, 500, etc.) as those pages are often still affected by injection issues, in which case there is still concern for browsers sniffing pages away from their actual content type.
    At "High" threshold this scan rule will not alert on client or server error responses.`
- URL: http://host.docker.internal:4173/assets/instrument-sans-latin-wght-normal-BbzFLZTg.woff2
  - Node Name: `http://host.docker.internal:4173/assets/instrument-sans-latin-wght-normal-BbzFLZTg.woff2`
  - Method: `GET`
  - Parameter: `x-content-type-options`
  - Attack: ``
  - Evidence: ``
  - Other Info: `This issue still applies to error type pages (401, 403, 500, etc.) as those pages are often still affected by injection issues, in which case there is still concern for browsers sniffing pages away from their actual content type.
    At "High" threshold this scan rule will not alert on client or server error responses.`
- URL: http://host.docker.internal:4173/favicon.ico
  - Node Name: `http://host.docker.internal:4173/favicon.ico`
  - Method: `GET`
  - Parameter: `x-content-type-options`
  - Attack: ``
  - Evidence: ``
  - Other Info: `This issue still applies to error type pages (401, 403, 500, etc.) as those pages are often still affected by injection issues, in which case there is still concern for browsers sniffing pages away from their actual content type.
    At "High" threshold this scan rule will not alert on client or server error responses.`
- URL: http://host.docker.internal:4173/login
  - Node Name: `http://host.docker.internal:4173/login`
  - Method: `GET`
  - Parameter: `x-content-type-options`
  - Attack: ``
  - Evidence: ``
  - Other Info: `This issue still applies to error type pages (401, 403, 500, etc.) as those pages are often still affected by injection issues, in which case there is still concern for browsers sniffing pages away from their actual content type.
    At "High" threshold this scan rule will not alert on client or server error responses.`

Instances: Systemic

### Solution

Ensure that the application/web server sets the Content-Type header appropriately, and that it sets the X-Content-Type-Options header to 'nosniff' for all web pages.
If possible, ensure that the end user uses a standards-compliant and modern web browser that does not perform MIME-sniffing at all, or that can be directed by the web application/web server to not perform MIME-sniffing.

### Reference

- [ https://learn.microsoft.com/en-us/previous-versions/windows/internet-explorer/ie-developer/compatibility/gg622941(v=vs.85) ](<https://learn.microsoft.com/en-us/previous-versions/windows/internet-explorer/ie-developer/compatibility/gg622941(v=vs.85)>)
- [ https://community.owasp.org/Security_Headers ](https://community.owasp.org/Security_Headers)

#### CWE Id: [ 693 ](https://cwe.mitre.org/data/definitions/693.html)

#### WASC Id: 15

#### Source ID: 3

### [ Authentication Request Identified ](https://www.zaproxy.org/docs/alerts/10111/)

##### Informational (High)

### Description

The given request has been identified as an authentication request. The 'Other Info' field contains a set of key=value lines which identify any relevant fields. If the request is in a context which has an Authentication Method set to "Auto-Detect" then this rule will change the authentication to match the request identified.

- URL: http://host.docker.internal:4173/login
  - Node Name: `http://host.docker.internal:4173/login ()(email,password,remember)`
  - Method: `POST`
  - Parameter: `email`
  - Attack: ``
  - Evidence: `password`
  - Other Info: `userParam=email
    userValue=zaproxy@example.com
    passwordParam=password
    referer=http://host.docker.internal:4173/login`
- URL: http://host.docker.internal:4173/login%3Fredirect=%252Faccount%252Fpolicies
  - Node Name: `http://host.docker.internal:4173/login (redirect)(email,password,remember)`
  - Method: `POST`
  - Parameter: `email`
  - Attack: ``
  - Evidence: `password`
  - Other Info: `userParam=email
    userValue=zaproxy@example.com
    passwordParam=password
    referer=http://host.docker.internal:4173/login?redirect=%2Faccount%2Fpolicies`

Instances: 2

### Solution

This is an informational alert rather than a vulnerability and so there is nothing to fix.

### Reference

- [ https://www.zaproxy.org/docs/desktop/addons/authentication-helper/auth-req-id/ ](https://www.zaproxy.org/docs/desktop/addons/authentication-helper/auth-req-id/)

#### Source ID: 3

### [ GET for POST ](https://www.zaproxy.org/docs/alerts/10058/)

##### Informational (High)

### Description

A request that was originally observed as a POST was also accepted as a GET. This issue does not represent a security weakness unto itself, however, it may facilitate simplification of other attacks. For example if the original POST is subject to Cross-Site Scripting (XSS), then this finding may indicate that a simplified (GET based) XSS may also be possible.

- URL: http://host.docker.internal:4173/forgot-password
  - Node Name: `http://host.docker.internal:4173/forgot-password (email)`
  - Method: `GET`
  - Parameter: ``
  - Attack: ``
  - Evidence: `GET http://host.docker.internal:4173/forgot-password?email=zaproxy@example.com HTTP/1.1`
  - Other Info: ``
- URL: http://host.docker.internal:4173/login
  - Node Name: `http://host.docker.internal:4173/login (email,password,remember)`
  - Method: `GET`
  - Parameter: ``
  - Attack: ``
  - Evidence: `GET http://host.docker.internal:4173/login?email=zaproxy@example.com&password=ZAP&remember=on HTTP/1.1`
  - Other Info: ``
- URL: http://host.docker.internal:4173/signup
  - Node Name: `http://host.docker.internal:4173/signup (acceptTerms,email,name,password)`
  - Method: `GET`
  - Parameter: ``
  - Attack: ``
  - Evidence: `GET http://host.docker.internal:4173/signup?acceptTerms=on&email=zaproxy@example.com&name=ZAP&password=ZAP HTTP/1.1`
  - Other Info: ``

Instances: 3

### Solution

Ensure that only POST is accepted where POST is expected.

### Reference

#### CWE Id: [ 16 ](https://cwe.mitre.org/data/definitions/16.html)

#### WASC Id: 20

#### Source ID: 1

### [ Non-Storable Content ](https://www.zaproxy.org/docs/alerts/10049/)

##### Informational (Medium)

### Description

The response contents are not storable by caching components such as proxy servers. If the response does not contain sensitive, personal or user-specific information, it may benefit from being stored and cached, to improve performance.

- URL: http://host.docker.internal:4173/account/claims
  - Node Name: `http://host.docker.internal:4173/account/claims`
  - Method: `GET`
  - Parameter: ``
  - Attack: ``
  - Evidence: `307`
  - Other Info: ``
- URL: http://host.docker.internal:4173/account/documents
  - Node Name: `http://host.docker.internal:4173/account/documents`
  - Method: `GET`
  - Parameter: ``
  - Attack: ``
  - Evidence: `307`
  - Other Info: ``
- URL: http://host.docker.internal:4173/account/policies
  - Node Name: `http://host.docker.internal:4173/account/policies`
  - Method: `GET`
  - Parameter: ``
  - Attack: ``
  - Evidence: `307`
  - Other Info: ``

Instances: 3

### Solution

The content may be marked as storable by ensuring that the following conditions are satisfied:
The request method must be understood by the cache and defined as being cacheable ("GET", "HEAD", and "POST" are currently defined as cacheable)
The response status code must be understood by the cache (one of the 1XX, 2XX, 3XX, 4XX, or 5XX response classes are generally understood)
The "no-store" cache directive must not appear in the request or response header fields
For caching by "shared" caches such as "proxy" caches, the "private" response directive must not appear in the response
For caching by "shared" caches such as "proxy" caches, the "Authorization" header field must not appear in the request, unless the response explicitly allows it (using one of the "must-revalidate", "public", or "s-maxage" Cache-Control response directives)
In addition to the conditions above, at least one of the following conditions must also be satisfied by the response:
It must contain an "Expires" header field
It must contain a "max-age" response directive
For "shared" caches such as "proxy" caches, it must contain a "s-maxage" response directive
It must contain a "Cache Control Extension" that allows it to be cached
It must have a status code that is defined as cacheable by default (200, 203, 204, 206, 300, 301, 404, 405, 410, 414, 501).

### Reference

- [ https://datatracker.ietf.org/doc/html/rfc7234 ](https://datatracker.ietf.org/doc/html/rfc7234)
- [ https://datatracker.ietf.org/doc/html/rfc7231 ](https://datatracker.ietf.org/doc/html/rfc7231)
- [ https://www.w3.org/Protocols/rfc2616/rfc2616-sec13.html ](https://www.w3.org/Protocols/rfc2616/rfc2616-sec13.html)

#### CWE Id: [ 524 ](https://cwe.mitre.org/data/definitions/524.html)

#### WASC Id: 13

#### Source ID: 3

### [ Storable and Cacheable Content ](https://www.zaproxy.org/docs/alerts/10049/)

##### Informational (Medium)

### Description

The response contents are storable by caching components such as proxy servers, and may be retrieved directly from the cache, rather than from the origin server by the caching servers, in response to similar requests from other users. If the response data is sensitive, personal or user-specific, this may result in sensitive information being leaked. In some cases, this may even result in a user gaining complete control of the session of another user, depending on the configuration of the caching components in use in their environment. This is primarily an issue where "shared" caching servers such as "proxy" caches are configured on the local network. This configuration is typically found in corporate or educational environments, for instance.

- URL: http://host.docker.internal:4173/
  - Node Name: `http://host.docker.internal:4173/`
  - Method: `GET`
  - Parameter: ``
  - Attack: ``
  - Evidence: `s-maxage=300`
  - Other Info: ``
- URL: http://host.docker.internal:4173/help
  - Node Name: `http://host.docker.internal:4173/help`
  - Method: `GET`
  - Parameter: ``
  - Attack: ``
  - Evidence: ``
  - Other Info: `In the absence of an explicitly specified caching lifetime directive in the response, a liberal lifetime heuristic of 1 year was assumed. This is permitted by rfc7234.`
- URL: http://host.docker.internal:4173/insurance/home
  - Node Name: `http://host.docker.internal:4173/insurance/home`
  - Method: `GET`
  - Parameter: ``
  - Attack: ``
  - Evidence: ``
  - Other Info: `In the absence of an explicitly specified caching lifetime directive in the response, a liberal lifetime heuristic of 1 year was assumed. This is permitted by rfc7234.`
- URL: http://host.docker.internal:4173/robots.txt
  - Node Name: `http://host.docker.internal:4173/robots.txt`
  - Method: `GET`
  - Parameter: ``
  - Attack: ``
  - Evidence: ``
  - Other Info: `In the absence of an explicitly specified caching lifetime directive in the response, a liberal lifetime heuristic of 1 year was assumed. This is permitted by rfc7234.`
- URL: http://host.docker.internal:4173/sitemap.xml
  - Node Name: `http://host.docker.internal:4173/sitemap.xml`
  - Method: `GET`
  - Parameter: ``
  - Attack: ``
  - Evidence: ``
  - Other Info: `In the absence of an explicitly specified caching lifetime directive in the response, a liberal lifetime heuristic of 1 year was assumed. This is permitted by rfc7234.`

Instances: Systemic

### Solution

Validate that the response does not contain sensitive, personal or user-specific information. If it does, consider the use of the following HTTP response headers, to limit, or prevent the content being stored and retrieved from the cache by another user:
Cache-Control: no-cache, no-store, must-revalidate, private
Pragma: no-cache
Expires: 0
This configuration directs both HTTP 1.0 and HTTP 1.1 compliant caching servers to not store the response, and to not retrieve the response (without validation) from the cache, in response to a similar request.

### Reference

- [ https://datatracker.ietf.org/doc/html/rfc7234 ](https://datatracker.ietf.org/doc/html/rfc7234)
- [ https://datatracker.ietf.org/doc/html/rfc7231 ](https://datatracker.ietf.org/doc/html/rfc7231)
- [ https://www.w3.org/Protocols/rfc2616/rfc2616-sec13.html ](https://www.w3.org/Protocols/rfc2616/rfc2616-sec13.html)

#### CWE Id: [ 524 ](https://cwe.mitre.org/data/definitions/524.html)

#### WASC Id: 13

#### Source ID: 3

### [ User Agent Fuzzer ](https://www.zaproxy.org/docs/alerts/10104/)

##### Informational (Medium)

### Description

Check for differences in response based on fuzzed User Agent (eg. mobile sites, access as a Search Engine Crawler). Compares the response statuscode and the hashcode of the response body with the original response.

- URL: http://host.docker.internal:4173/account/payments
  - Node Name: `http://host.docker.internal:4173/account/payments`
  - Method: `GET`
  - Parameter: `Header User-Agent`
  - Attack: `Mozilla/4.0 (compatible; MSIE 8.0; Windows NT 6.1)`
  - Evidence: ``
  - Other Info: ``
- URL: http://host.docker.internal:4173/forgot-password
  - Node Name: `http://host.docker.internal:4173/forgot-password ()(email)`
  - Method: `POST`
  - Parameter: `Header User-Agent`
  - Attack: `Mozilla/4.0 (compatible; MSIE 8.0; Windows NT 6.1)`
  - Evidence: ``
  - Other Info: ``
- URL: http://host.docker.internal:4173/login
  - Node Name: `http://host.docker.internal:4173/login ()(email,password,remember)`
  - Method: `POST`
  - Parameter: `Header User-Agent`
  - Attack: `Mozilla/4.0 (compatible; MSIE 8.0; Windows NT 6.1)`
  - Evidence: ``
  - Other Info: ``
- URL: http://host.docker.internal:4173/login%3Fredirect=%252Fquote%252Fretrieve
  - Node Name: `http://host.docker.internal:4173/login (redirect)(email,password,remember)`
  - Method: `POST`
  - Parameter: `Header User-Agent`
  - Attack: `Mozilla/4.0 (compatible; MSIE 8.0; Windows NT 6.1)`
  - Evidence: ``
  - Other Info: ``
- URL: http://host.docker.internal:4173/signup
  - Node Name: `http://host.docker.internal:4173/signup ()(acceptTerms,email,name,password)`
  - Method: `POST`
  - Parameter: `Header User-Agent`
  - Attack: `Mozilla/4.0 (compatible; MSIE 8.0; Windows NT 6.1)`
  - Evidence: ``
  - Other Info: ``

Instances: Systemic

### Solution

### Reference

- [ https://owasp.org/projects/web-security-testing-guide ](https://owasp.org/projects/web-security-testing-guide)

#### Source ID: 1

### [ User Controllable HTML Element Attribute (Potential XSS) ](https://www.zaproxy.org/docs/alerts/10031/)

##### Informational (Low)

### Description

This check looks at user-supplied input in query string parameters and POST data to identify where certain HTML attribute values might be controlled. This provides hot-spot detection for XSS (cross-site scripting) that will require further review by a security analyst to determine exploitability.

- URL: http://host.docker.internal:4173/quote%3Fnext=1&postcode=ZAP&type=car
  - Node Name: `http://host.docker.internal:4173/quote (next,postcode,type)`
  - Method: `GET`
  - Parameter: `postcode`
  - Attack: ``
  - Evidence: ``
  - Other Info: `User-controlled HTML attribute values were found. Try injecting special characters to see if XSS might be possible. The page at the following URL:

http://host.docker.internal:4173/quote?next=1&postcode=ZAP&type=car

appears to include user input in:
a(n) [input] tag [value] attribute

The user input found was:
postcode=ZAP

The user-controlled value was:
zap`

- URL: http://host.docker.internal:4173/quote%3Fnext=1&postcode=ZAP&type=car
  - Node Name: `http://host.docker.internal:4173/quote (next,postcode,type)`
  - Method: `GET`
  - Parameter: `type`
  - Attack: ``
  - Evidence: ``
  - Other Info: `User-controlled HTML attribute values were found. Try injecting special characters to see if XSS might be possible. The page at the following URL:

http://host.docker.internal:4173/quote?next=1&postcode=ZAP&type=car

appears to include user input in:
a(n) [input] tag [value] attribute

The user input found was:
type=car

The user-controlled value was:
car`

- URL: http://host.docker.internal:4173/quote%3Ftype=car
  - Node Name: `http://host.docker.internal:4173/quote (type)`
  - Method: `GET`
  - Parameter: `type`
  - Attack: ``
  - Evidence: ``
  - Other Info: `User-controlled HTML attribute values were found. Try injecting special characters to see if XSS might be possible. The page at the following URL:

http://host.docker.internal:4173/quote?type=car

appears to include user input in:
a(n) [input] tag [value] attribute

The user input found was:
type=car

The user-controlled value was:
car`

- URL: http://host.docker.internal:4173/reviews%3Ftag=buying_online
  - Node Name: `http://host.docker.internal:4173/reviews (tag)`
  - Method: `GET`
  - Parameter: `tag`
  - Attack: ``
  - Evidence: ``
  - Other Info: `User-controlled HTML attribute values were found. Try injecting special characters to see if XSS might be possible. The page at the following URL:

http://host.docker.internal:4173/reviews?tag=buying_online

appears to include user input in:
a(n) [option] tag [value] attribute

The user input found was:
tag=buying_online

The user-controlled value was:
buying_online`

Instances: 4

### Solution

Validate all input and sanitize output it before writing to any HTML attributes.

### Reference

- [ https://cheatsheetseries.owasp.org/cheatsheets/Input_Validation_Cheat_Sheet.html ](https://cheatsheetseries.owasp.org/cheatsheets/Input_Validation_Cheat_Sheet.html)

#### CWE Id: [ 20 ](https://cwe.mitre.org/data/definitions/20.html)

#### WASC Id: 20

#### Source ID: 3
