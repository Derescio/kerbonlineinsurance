# ZAP Scanning Report

ZAP by [Checkmarx](https://checkmarx.com/).

## Summary of Alerts

| Risk Level    | Number of Alerts |
| ------------- | ---------------- |
| High          | 0                |
| Medium        | 2                |
| Low           | 3                |
| Informational | 13               |

## Insights

| Level | Reason        | Site                                           | Description                                                        | Statistic |
| ----- | ------------- | ---------------------------------------------- | ------------------------------------------------------------------ | --------- |
| Low   | Warning       |                                                | ZAP warnings logged - see the zap.log file for details             | 9         |
| Info  | Informational | https://kerbonlineinsurance-staging.vercel.app | Percentage of responses with status code 2xx                       | 90 %      |
| Info  | Informational | https://kerbonlineinsurance-staging.vercel.app | Percentage of responses with status code 3xx                       | 3 %       |
| Info  | Informational | https://kerbonlineinsurance-staging.vercel.app | Percentage of responses with status code 4xx                       | 6 %       |
| Info  | Informational | https://kerbonlineinsurance-staging.vercel.app | Percentage of endpoints with content type application/javascript   | 28 %      |
| Info  | Informational | https://kerbonlineinsurance-staging.vercel.app | Percentage of endpoints with content type application/json         | 24 %      |
| Info  | Informational | https://kerbonlineinsurance-staging.vercel.app | Percentage of endpoints with content type font/woff2               | 2 %       |
| Info  | Informational | https://kerbonlineinsurance-staging.vercel.app | Percentage of endpoints with content type image/avif               | 1 %       |
| Info  | Informational | https://kerbonlineinsurance-staging.vercel.app | Percentage of endpoints with content type image/jpeg               | 1 %       |
| Info  | Informational | https://kerbonlineinsurance-staging.vercel.app | Percentage of endpoints with content type image/png                | 1 %       |
| Info  | Informational | https://kerbonlineinsurance-staging.vercel.app | Percentage of endpoints with content type image/vnd.microsoft.icon | 1 %       |
| Info  | Informational | https://kerbonlineinsurance-staging.vercel.app | Percentage of endpoints with content type text/css                 | 3 %       |
| Info  | Informational | https://kerbonlineinsurance-staging.vercel.app | Percentage of endpoints with content type text/html                | 30 %      |
| Info  | Informational | https://kerbonlineinsurance-staging.vercel.app | Percentage of endpoints with method GET                            | 75 %      |
| Info  | Informational | https://kerbonlineinsurance-staging.vercel.app | Percentage of endpoints with method POST                           | 24 %      |
| Info  | Informational | https://kerbonlineinsurance-staging.vercel.app | Count of total endpoints                                           | 125       |
| Info  | Informational | https://kerbonlineinsurance-staging.vercel.app | Percentage of slow responses                                       | 63 %      |

## Alerts

| Name                                                           | Risk Level    | Number of Instances |
| -------------------------------------------------------------- | ------------- | ------------------- |
| Absence of Anti-CSRF Tokens                                    | Medium        | Systemic            |
| Cross-Domain Misconfiguration                                  | Medium        | Systemic            |
| Cross-Origin-Embedder-Policy Header Missing or Invalid         | Low           | 3                   |
| Cross-Origin-Opener-Policy Header Missing or Invalid           | Low           | 3                   |
| Cross-Origin-Resource-Policy Header Missing or Invalid         | Low           | 3                   |
| Authentication Request Identified                              | Informational | 2                   |
| Base64 Disclosure                                              | Informational | 8                   |
| Information Disclosure - Information in Browser sessionStorage | Informational | 12                  |
| Non-Storable Content                                           | Informational | 1                   |
| Re-examine Cache-control Directives                            | Informational | Systemic            |
| Retrieved from Cache                                           | Informational | Systemic            |
| Sec-Fetch-Dest Header is Missing                               | Informational | 3                   |
| Sec-Fetch-Mode Header is Missing                               | Informational | 3                   |
| Sec-Fetch-Site Header is Missing                               | Informational | 3                   |
| Sec-Fetch-User Header is Missing                               | Informational | 3                   |
| Session Management Response Identified                         | Informational | 6                   |
| Storable but Non-Cacheable Content                             | Informational | Systemic            |
| User Controllable HTML Element Attribute (Potential XSS)       | Informational | 2                   |

## Alert Detail

### [ Absence of Anti-CSRF Tokens ](https://www.zaproxy.org/docs/alerts/10202/)

##### Medium (Low)

### Description

No Anti-CSRF tokens were found in a HTML submission form.
A cross-site request forgery is an attack that involves forcing a victim to send an HTTP request to a target destination without their knowledge or intent in order to perform an action as the victim. The underlying cause is application functionality using predictable URL/form actions in a repeatable way. The nature of the attack is that CSRF exploits the trust that a web site has for a user. By contrast, cross-site scripting (XSS) exploits the trust that a user has for a web site. Like XSS, CSRF attacks are not necessarily cross-site, but they can be. Cross-site request forgery is also known as CSRF, XSRF, one-click attack, session riding, confused deputy, and sea surf.

CSRF attacks are effective in a number of situations, including: * The victim has an active session on the target site. * The victim is authenticated via HTTP auth on the target site. * The victim is on the same local network as the target site.

CSRF has primarily been used to perform an action against a target site using the victim's privileges, but recent techniques have been discovered to disclose information by gaining access to the response. The risk of information disclosure is dramatically increased when the target site is vulnerable to XSS, because XSS can be used as a platform for CSRF, allowing the attack to operate within the bounds of the same-origin policy.

- URL: https://kerbonlineinsurance-staging.vercel.app/forgot-password
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/forgot-password`
  - Method: `GET`
  - Parameter: ``
  - Attack: ``
  - Evidence: `<form class="auth__form" noValidate="" method="post">`
  - Other Info: `No known Anti-CSRF token [anticsrf, CSRFToken, __RequestVerificationToken, csrfmiddlewaretoken, authenticity_token, OWASP_CSRFTOKEN, anoncsrf, csrf_token, _csrf, _csrfSecret, __csrf_magic, CSRF, _token, _csrf_token, _csrfToken] was found in the following HTML form: [Form 1: "_R_58laq_" ].`
- URL: https://kerbonlineinsurance-staging.vercel.app/login
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/login`
  - Method: `GET`
  - Parameter: ``
  - Attack: ``
  - Evidence: `<form class="auth__form" noValidate="" method="post">`
  - Other Info: `No known Anti-CSRF token [anticsrf, CSRFToken, __RequestVerificationToken, csrfmiddlewaretoken, authenticity_token, OWASP_CSRFTOKEN, anoncsrf, csrf_token, _csrf, _csrfSecret, __csrf_magic, CSRF, _token, _csrf_token, _csrfToken] was found in the following HTML form: [Form 1: "_R_1b8laq_" "_R_98laq_" "remember" ].`
- URL: https://kerbonlineinsurance-staging.vercel.app/login%3Fredirect=%252Faccount%252Fpolicies
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/login (redirect)`
  - Method: `GET`
  - Parameter: ``
  - Attack: ``
  - Evidence: `<form class="auth__form" noValidate="" method="post">`
  - Other Info: `No known Anti-CSRF token [anticsrf, CSRFToken, __RequestVerificationToken, csrfmiddlewaretoken, authenticity_token, OWASP_CSRFTOKEN, anoncsrf, csrf_token, _csrf, _csrfSecret, __csrf_magic, CSRF, _token, _csrf_token, _csrfToken] was found in the following HTML form: [Form 1: "_R_1b8laq_" "_R_98laq_" "remember" ].`
- URL: https://kerbonlineinsurance-staging.vercel.app/signup
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/signup`
  - Method: `GET`
  - Parameter: ``
  - Attack: ``
  - Evidence: `<form class="auth__form" noValidate="" method="post">`
  - Other Info: `No known Anti-CSRF token [anticsrf, CSRFToken, __RequestVerificationToken, csrfmiddlewaretoken, authenticity_token, OWASP_CSRFTOKEN, anoncsrf, csrf_token, _csrf, _csrfSecret, __csrf_magic, CSRF, _token, _csrf_token, _csrfToken] was found in the following HTML form: [Form 1: "_R_b8laq_" "_R_d8laq_" "acceptTerms" "signup-password" ].`
- URL: https://kerbonlineinsurance-staging.vercel.app/login
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/login ()(email,password,remember)`
  - Method: `POST`
  - Parameter: ``
  - Attack: ``
  - Evidence: `<form class="auth__form" noValidate="" method="post">`
  - Other Info: `No known Anti-CSRF token [anticsrf, CSRFToken, __RequestVerificationToken, csrfmiddlewaretoken, authenticity_token, OWASP_CSRFTOKEN, anoncsrf, csrf_token, _csrf, _csrfSecret, __csrf_magic, CSRF, _token, _csrf_token, _csrfToken] was found in the following HTML form: [Form 1: "_R_1b8laq_" "_R_98laq_" "remember" ].`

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

### [ Cross-Domain Misconfiguration ](https://www.zaproxy.org/docs/alerts/10098/)

##### Medium (Medium)

### Description

Web browser data loading may be possible, due to a Cross Origin Resource Sharing (CORS) misconfiguration on the web server.

- URL: https://kerbonlineinsurance-staging.vercel.app/assets/_site-Em0ytXN8.js
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/assets/_site-Em0ytXN8.js`
  - Method: `GET`
  - Parameter: ``
  - Attack: ``
  - Evidence: `Access-Control-Allow-Origin: *`
  - Other Info: `The CORS misconfiguration on the web server permits cross-domain read requests from arbitrary third party domains, using unauthenticated APIs on this domain. Web browser implementations do not permit arbitrary third parties to read the response from authenticated APIs, however. This reduces the risk somewhat. This misconfiguration could be used by an attacker to access data that is available in an unauthenticated manner, but which uses some other form of security, such as IP address white-listing.`
- URL: https://kerbonlineinsurance-staging.vercel.app/assets/_site-F7gRf0xU.js
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/assets/_site-F7gRf0xU.js`
  - Method: `GET`
  - Parameter: ``
  - Attack: ``
  - Evidence: `Access-Control-Allow-Origin: *`
  - Other Info: `The CORS misconfiguration on the web server permits cross-domain read requests from arbitrary third party domains, using unauthenticated APIs on this domain. Web browser implementations do not permit arbitrary third parties to read the response from authenticated APIs, however. This reduces the risk somewhat. This misconfiguration could be used by an attacker to access data that is available in an unauthenticated manner, but which uses some other form of security, such as IP address white-listing.`
- URL: https://kerbonlineinsurance-staging.vercel.app/assets/index-Q6cMTqJT.css
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/assets/index-Q6cMTqJT.css`
  - Method: `GET`
  - Parameter: ``
  - Attack: ``
  - Evidence: `Access-Control-Allow-Origin: *`
  - Other Info: `The CORS misconfiguration on the web server permits cross-domain read requests from arbitrary third party domains, using unauthenticated APIs on this domain. Web browser implementations do not permit arbitrary third parties to read the response from authenticated APIs, however. This reduces the risk somewhat. This misconfiguration could be used by an attacker to access data that is available in an unauthenticated manner, but which uses some other form of security, such as IP address white-listing.`
- URL: https://kerbonlineinsurance-staging.vercel.app/assets/reviews-DL2XJytS.css
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/assets/reviews-DL2XJytS.css`
  - Method: `GET`
  - Parameter: ``
  - Attack: ``
  - Evidence: `Access-Control-Allow-Origin: *`
  - Other Info: `The CORS misconfiguration on the web server permits cross-domain read requests from arbitrary third party domains, using unauthenticated APIs on this domain. Web browser implementations do not permit arbitrary third parties to read the response from authenticated APIs, however. This reduces the risk somewhat. This misconfiguration could be used by an attacker to access data that is available in an unauthenticated manner, but which uses some other form of security, such as IP address white-listing.`
- URL: https://kerbonlineinsurance-staging.vercel.app/assets/styles-db3DUTS4.css
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/assets/styles-db3DUTS4.css`
  - Method: `GET`
  - Parameter: ``
  - Attack: ``
  - Evidence: `Access-Control-Allow-Origin: *`
  - Other Info: `The CORS misconfiguration on the web server permits cross-domain read requests from arbitrary third party domains, using unauthenticated APIs on this domain. Web browser implementations do not permit arbitrary third parties to read the response from authenticated APIs, however. This reduces the risk somewhat. This misconfiguration could be used by an attacker to access data that is available in an unauthenticated manner, but which uses some other form of security, such as IP address white-listing.`

Instances: Systemic

### Solution

Ensure that sensitive data is not available in an unauthenticated manner (using IP address white-listing, for instance).
Configure the "Access-Control-Allow-Origin" HTTP header to a more restrictive set of domains, or remove all CORS headers entirely, to allow the web browser to enforce the Same Origin Policy (SOP) in a more restrictive manner.

### Reference

- [ https://vulncat.fortify.com/en/detail?category=HTML5&subcategory=Overly%20Permissive%20CORS%20Policy ](https://vulncat.fortify.com/en/detail?category=HTML5&subcategory=Overly%20Permissive%20CORS%20Policy)

#### CWE Id: [ 264 ](https://cwe.mitre.org/data/definitions/264.html)

#### WASC Id: 14

#### Source ID: 3

### [ Cross-Origin-Embedder-Policy Header Missing or Invalid ](https://www.zaproxy.org/docs/alerts/90004/)

##### Low (Medium)

### Description

Cross-Origin-Embedder-Policy header is a response header that prevents a document from loading any cross-origin resources that don't explicitly grant the document permission (using CORP or CORS).

- URL: https://kerbonlineinsurance-staging.vercel.app
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app`
  - Method: `GET`
  - Parameter: `Cross-Origin-Embedder-Policy`
  - Attack: ``
  - Evidence: ``
  - Other Info: ``
- URL: https://kerbonlineinsurance-staging.vercel.app/
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/`
  - Method: `GET`
  - Parameter: `Cross-Origin-Embedder-Policy`
  - Attack: ``
  - Evidence: ``
  - Other Info: ``
- URL: https://kerbonlineinsurance-staging.vercel.app/login
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/login`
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

- URL: https://kerbonlineinsurance-staging.vercel.app
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app`
  - Method: `GET`
  - Parameter: `Cross-Origin-Opener-Policy`
  - Attack: ``
  - Evidence: ``
  - Other Info: ``
- URL: https://kerbonlineinsurance-staging.vercel.app/
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/`
  - Method: `GET`
  - Parameter: `Cross-Origin-Opener-Policy`
  - Attack: ``
  - Evidence: ``
  - Other Info: ``
- URL: https://kerbonlineinsurance-staging.vercel.app/login
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/login`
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

- URL: https://kerbonlineinsurance-staging.vercel.app
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app`
  - Method: `GET`
  - Parameter: `Cross-Origin-Resource-Policy`
  - Attack: ``
  - Evidence: ``
  - Other Info: ``
- URL: https://kerbonlineinsurance-staging.vercel.app/
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/`
  - Method: `GET`
  - Parameter: `Cross-Origin-Resource-Policy`
  - Attack: ``
  - Evidence: ``
  - Other Info: ``
- URL: https://kerbonlineinsurance-staging.vercel.app/login
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/login`
  - Method: `GET`
  - Parameter: `Cross-Origin-Resource-Policy`
  - Attack: ``
  - Evidence: ``
  - Other Info: ``

Instances: 3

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

### [ Authentication Request Identified ](https://www.zaproxy.org/docs/alerts/10111/)

##### Informational (High)

### Description

The given request has been identified as an authentication request. The 'Other Info' field contains a set of key=value lines which identify any relevant fields. If the request is in a context which has an Authentication Method set to "Auto-Detect" then this rule will change the authentication to match the request identified.

- URL: https://kerbonlineinsurance-staging.vercel.app/login
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/login ()(email,password,remember)`
  - Method: `POST`
  - Parameter: `email`
  - Attack: ``
  - Evidence: `password`
  - Other Info: `userParam=email
    userValue=zaproxy@example.com
    passwordParam=password
    referer=https://kerbonlineinsurance-staging.vercel.app/login`
- URL: https://kerbonlineinsurance-staging.vercel.app/login%3Fredirect=%252Faccount%252Fpolicies
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/login (redirect)(email,password,remember)`
  - Method: `POST`
  - Parameter: `email`
  - Attack: ``
  - Evidence: `password`
  - Other Info: `userParam=email
    userValue=zaproxy@example.com
    passwordParam=password
    referer=https://kerbonlineinsurance-staging.vercel.app/login?redirect=%2Faccount%2Fpolicies`

Instances: 2

### Solution

This is an informational alert rather than a vulnerability and so there is nothing to fix.

### Reference

- [ https://www.zaproxy.org/docs/desktop/addons/authentication-helper/auth-req-id/ ](https://www.zaproxy.org/docs/desktop/addons/authentication-helper/auth-req-id/)

#### Source ID: 3

### [ Base64 Disclosure ](https://www.zaproxy.org/docs/alerts/10094/)

##### Informational (Medium)

### Description

Base64 encoded data was disclosed by the application/web server. Note: in the interests of performance not all base64 strings in the response were analyzed individually, the entire response should be looked at by the analyst/security team/developer(s).

- URL: https://kerbonlineinsurance-staging.vercel.app
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app`
  - Method: `GET`
  - Parameter: ``
  - Attack: ``
  - Evidence: `/assets/bricolage-grotesque-latin-opsz-normal-X4zQ_P2z`
  - Other Info: `��,z�?n���V�{�+�׬�羕�b��)�?����������`
- URL: https://kerbonlineinsurance-staging.vercel.app/
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/`
  - Method: `GET`
  - Parameter: ``
  - Attack: ``
  - Evidence: `/assets/bricolage-grotesque-latin-opsz-normal-X4zQ_P2z`
  - Other Info: `��,z�?n���V�{�+�׬�羕�b��)�?����������`
- URL: https://kerbonlineinsurance-staging.vercel.app/help
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/help`
  - Method: `GET`
  - Parameter: ``
  - Attack: ``
  - Evidence: `/assets/bricolage-grotesque-latin-opsz-normal-X4zQ_P2z`
  - Other Info: `��,z�?n���V�{�+�׬�羕�b��)�?����������`
- URL: https://kerbonlineinsurance-staging.vercel.app/login
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/login`
  - Method: `GET`
  - Parameter: ``
  - Attack: ``
  - Evidence: `/assets/ResendVerification-Bq48Kkso`
  - Other Info: `��,z�?E���^�'�q�b����
    ��`
- URL: https://kerbonlineinsurance-staging.vercel.app/quote%3Ftype=home
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/quote (type)`
  - Method: `GET`
  - Parameter: ``
  - Attack: ``
  - Evidence: `/assets/bricolage-grotesque-latin-opsz-normal-X4zQ_P2z`
  - Other Info: `��,z�?n���V�{�+�׬�羕�b��)�?����������`
- URL: https://kerbonlineinsurance-staging.vercel.app/reviews
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/reviews`
  - Method: `GET`
  - Parameter: ``
  - Attack: ``
  - Evidence: `/assets/bricolage-grotesque-latin-opsz-normal-X4zQ_P2z`
  - Other Info: `��,z�?n���V�{�+�׬�羕�b��)�?����������`
- URL: https://kerbonlineinsurance-staging.vercel.app/robots.txt
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/robots.txt`
  - Method: `GET`
  - Parameter: ``
  - Attack: ``
  - Evidence: `/assets/bricolage-grotesque-latin-opsz-normal-X4zQ_P2z`
  - Other Info: `��,z�?n���V�{�+�׬�羕�b��)�?����������`
- URL: https://kerbonlineinsurance-staging.vercel.app/sitemap.xml
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/sitemap.xml`
  - Method: `GET`
  - Parameter: ``
  - Attack: ``
  - Evidence: `/assets/bricolage-grotesque-latin-opsz-normal-X4zQ_P2z`
  - Other Info: `��,z�?n���V�{�+�׬�羕�b��)�?����������`

Instances: 8

### Solution

Manually confirm that the Base64 data does not leak sensitive information, and that the data cannot be aggregated/used to exploit other vulnerabilities.

### Reference

- [ https://projects.webappsec.org/w/page/13246936/Information%20Leakage ](https://projects.webappsec.org/w/page/13246936/Information%20Leakage)

#### CWE Id: [ 319 ](https://cwe.mitre.org/data/definitions/319.html)

#### WASC Id: 13

#### Source ID: 3

### [ Information Disclosure - Information in Browser sessionStorage ](https://www.zaproxy.org/docs/alerts/120000/)

##### Informational (High)

### Description

Information was stored in browser sessionStorage.
This is not unusual or necessarily unsafe - this informational alert has been raised to help you get a better understanding of what this app is doing. For more details see the Client tabs - this information was set directly in the browser and will therefore not necessarily appear in this form in any HTTP(S) messages.

- URL: https://kerbonlineinsurance-staging.vercel.app/
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/`
  - Method: `GET`
  - Parameter: `kerb:idempotency:account.keep`
  - Attack: ``
  - Evidence: ``
  - Other Info: `The following data (key=value) was set: kerb:idempotency:account.keep=f5143454-2168-4d52-b405-5f1e7f155510
    Note that this alert will only be raised once for each URL + key.`
- URL: https://kerbonlineinsurance-staging.vercel.app/
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/`
  - Method: `GET`
  - Parameter: `tsr-scroll-restoration-v1_3`
  - Attack: ``
  - Evidence: ``
  - Other Info: `The following data (key=value) was set: tsr-scroll-restoration-v1_3={"98jyhk":{},"e907aj":{}}
    Note that this alert will only be raised once for each URL + key.`
- URL: https://kerbonlineinsurance-staging.vercel.app/help
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/help`
  - Method: `GET`
  - Parameter: `tsr-scroll-restoration-v1_3`
  - Attack: ``
  - Evidence: ``
  - Other Info: `The following data (key=value) was set: tsr-scroll-restoration-v1_3={"wu7qr":{},"ahxbp":{},"gqkj5i":{}}
    Note that this alert will only be raised once for each URL + key.`
- URL: https://kerbonlineinsurance-staging.vercel.app/help/claims
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/help/claims`
  - Method: `GET`
  - Parameter: `tsr-scroll-restoration-v1_3`
  - Attack: ``
  - Evidence: ``
  - Other Info: `The following data (key=value) was set: tsr-scroll-restoration-v1_3={"wu7qr":{},"ahxbp":{},"gqkj5i":{},"6v29v":{},"upgcm":{"window":{"scrollX":0,"scrollY":591}},"q56fh":{},"fnegkh":{"window":{"scrollX":0,"scrollY":3032}},"aana4":{},"p8azm":{"window":{"scrollX":0,"scrollY":3081}},"ne3d8":{},"tnevy":{"window":{"scrollX":0,"scrollY":3032}}}
    Note that this alert will only be raised once for each URL + key.`
- URL: https://kerbonlineinsurance-staging.vercel.app/insurance/car
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/insurance/car`
  - Method: `GET`
  - Parameter: `tsr-scroll-restoration-v1_3`
  - Attack: ``
  - Evidence: ``
  - Other Info: `The following data (key=value) was set: tsr-scroll-restoration-v1_3={"wu7qr":{},"ahxbp":{},"gqkj5i":{},"6v29v":{},"upgcm":{"window":{"scrollX":0,"scrollY":591}}}
    Note that this alert will only be raised once for each URL + key.`
- URL: https://kerbonlineinsurance-staging.vercel.app/insurance/condo
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/insurance/condo`
  - Method: `GET`
  - Parameter: `tsr-scroll-restoration-v1_3`
  - Attack: ``
  - Evidence: ``
  - Other Info: `The following data (key=value) was set: tsr-scroll-restoration-v1_3={"wu7qr":{},"ahxbp":{},"gqkj5i":{},"6v29v":{},"upgcm":{"window":{"scrollX":0,"scrollY":591}},"q56fh":{},"fnegkh":{"window":{"scrollX":0,"scrollY":3032}}}
    Note that this alert will only be raised once for each URL + key.`
- URL: https://kerbonlineinsurance-staging.vercel.app/insurance/home
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/insurance/home`
  - Method: `GET`
  - Parameter: `tsr-scroll-restoration-v1_3`
  - Attack: ``
  - Evidence: ``
  - Other Info: `The following data (key=value) was set: tsr-scroll-restoration-v1_3={"98jyhk":{},"e907aj":{},"or07w":{},"kkkbjf":{},"erseig":{"window":{"scrollX":0,"scrollY":269}},"6kuo8":{},"5j2cwg":{"window":{"scrollX":0,"scrollY":2335}},"iwhd9h":{},"ijmur":{"window":{"scrollX":0,"scrollY":3008}}}
    Note that this alert will only be raised once for each URL + key.`
- URL: https://kerbonlineinsurance-staging.vercel.app/insurance/landlord
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/insurance/landlord`
  - Method: `GET`
  - Parameter: `tsr-scroll-restoration-v1_3`
  - Attack: ``
  - Evidence: ``
  - Other Info: `The following data (key=value) was set: tsr-scroll-restoration-v1_3={"wu7qr":{},"ahxbp":{},"gqkj5i":{},"6v29v":{},"upgcm":{"window":{"scrollX":0,"scrollY":591}},"q56fh":{},"fnegkh":{"window":{"scrollX":0,"scrollY":3032}},"aana4":{},"p8azm":{"window":{"scrollX":0,"scrollY":3081}}}
    Note that this alert will only be raised once for each URL + key.`
- URL: https://kerbonlineinsurance-staging.vercel.app/insurance/pet
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/insurance/pet`
  - Method: `GET`
  - Parameter: `tsr-scroll-restoration-v1_3`
  - Attack: ``
  - Evidence: ``
  - Other Info: `The following data (key=value) was set: tsr-scroll-restoration-v1_3={"98jyhk":{},"e907aj":{},"or07w":{},"kkkbjf":{},"erseig":{"window":{"scrollX":0,"scrollY":269}},"6kuo8":{},"5j2cwg":{"window":{"scrollX":0,"scrollY":2335}},"iwhd9h":{},"ijmur":{"window":{"scrollX":0,"scrollY":3008}},"gvk4c":{},"s64p9j":{"window":{"scrollX":0,"scrollY":3057}},"daxik":{},"f64e5h":{"window":{"scrollX":0,"scrollY":3106}}}
    Note that this alert will only be raised once for each URL + key.`
- URL: https://kerbonlineinsurance-staging.vercel.app/insurance/tenant
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/insurance/tenant`
  - Method: `GET`
  - Parameter: `tsr-scroll-restoration-v1_3`
  - Attack: ``
  - Evidence: ``
  - Other Info: `The following data (key=value) was set: tsr-scroll-restoration-v1_3={"98jyhk":{},"e907aj":{},"or07w":{},"kkkbjf":{},"erseig":{"window":{"scrollX":0,"scrollY":269}},"6kuo8":{},"5j2cwg":{"window":{"scrollX":0,"scrollY":2335}},"iwhd9h":{},"ijmur":{"window":{"scrollX":0,"scrollY":3008}},"gvk4c":{},"s64p9j":{"window":{"scrollX":0,"scrollY":3057}}}
    Note that this alert will only be raised once for each URL + key.`
- URL: https://kerbonlineinsurance-staging.vercel.app/login
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/login`
  - Method: `GET`
  - Parameter: `tsr-scroll-restoration-v1_3`
  - Attack: ``
  - Evidence: ``
  - Other Info: `The following data (key=value) was set: tsr-scroll-restoration-v1_3={"98jyhk":{},"e907aj":{},"or07w":{},"kkkbjf":{},"erseig":{"window":{"scrollX":0,"scrollY":269}}}
    Note that this alert will only be raised once for each URL + key.`
- URL: https://kerbonlineinsurance-staging.vercel.app/login%3Fredirect=%252Faccount%252Fclaims
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/login (redirect)`
  - Method: `GET`
  - Parameter: `tsr-scroll-restoration-v1_3`
  - Attack: ``
  - Evidence: ``
  - Other Info: `The following data (key=value) was set: tsr-scroll-restoration-v1_3={"98jyhk":{}}
    Note that this alert will only be raised once for each URL + key.`

Instances: 12

### Solution

This is an informational alert and no action is necessary.

### Reference

#### CWE Id: [ 359 ](https://cwe.mitre.org/data/definitions/359.html)

#### WASC Id: 13

#### Source ID: 3

### [ Non-Storable Content ](https://www.zaproxy.org/docs/alerts/10049/)

##### Informational (Medium)

### Description

The response contents are not storable by caching components such as proxy servers. If the response does not contain sensitive, personal or user-specific information, it may benefit from being stored and cached, to improve performance.

- URL: https://kerbonlineinsurance-staging.vercel.app/login
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/login`
  - Method: `GET`
  - Parameter: ``
  - Attack: ``
  - Evidence: `no-store`
  - Other Info: ``

Instances: 1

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

### [ Re-examine Cache-control Directives ](https://www.zaproxy.org/docs/alerts/10015/)

##### Informational (Low)

### Description

The cache-control header has not been set properly or is missing, allowing the browser and proxies to cache content. For static assets like css, js, or image files this might be intended, however, the resources should be reviewed to ensure that no sensitive content will be cached.

- URL: https://kerbonlineinsurance-staging.vercel.app
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app`
  - Method: `GET`
  - Parameter: `cache-control`
  - Attack: ``
  - Evidence: `public, max-age=0`
  - Other Info: ``
- URL: https://kerbonlineinsurance-staging.vercel.app/
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/`
  - Method: `GET`
  - Parameter: `cache-control`
  - Attack: ``
  - Evidence: `public, max-age=0`
  - Other Info: ``
- URL: https://kerbonlineinsurance-staging.vercel.app/login
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/login`
  - Method: `GET`
  - Parameter: `cache-control`
  - Attack: ``
  - Evidence: `private, no-store`
  - Other Info: ``
- URL: https://kerbonlineinsurance-staging.vercel.app/quote%3Ftype=home
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/quote (type)`
  - Method: `GET`
  - Parameter: `cache-control`
  - Attack: ``
  - Evidence: `public, max-age=0, must-revalidate`
  - Other Info: ``
- URL: https://kerbonlineinsurance-staging.vercel.app/reviews
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/reviews`
  - Method: `GET`
  - Parameter: `cache-control`
  - Attack: ``
  - Evidence: `public, max-age=0`
  - Other Info: ``

Instances: Systemic

### Solution

For secure content, ensure the cache-control HTTP header is set with "no-cache, no-store, must-revalidate". If an asset should be cached consider setting the directives "public, max-age, immutable".

### Reference

- [ https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html#web-content-caching ](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html#web-content-caching)
- [ https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Cache-Control ](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Cache-Control)
- [ https://grayduck.mn/2021/09/13/cache-control-recommendations/ ](https://grayduck.mn/2021/09/13/cache-control-recommendations/)

#### CWE Id: [ 525 ](https://cwe.mitre.org/data/definitions/525.html)

#### WASC Id: 13

#### Source ID: 3

### [ Retrieved from Cache ](https://www.zaproxy.org/docs/alerts/10050/)

##### Informational (Medium)

### Description

The content was retrieved from a shared cache. If the response data is sensitive, personal or user-specific, this may result in sensitive information being leaked. In some cases, this may even result in a user gaining complete control of the session of another user, depending on the configuration of the caching components in use in their environment. This is primarily an issue where caching servers such as "proxy" caches are configured on the local network. This configuration is typically found in corporate or educational environments, for instance.

- URL: https://kerbonlineinsurance-staging.vercel.app
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app`
  - Method: `GET`
  - Parameter: ``
  - Attack: ``
  - Evidence: `Age: 0`
  - Other Info: `The presence of the 'Age' header indicates that a HTTP/1.1 compliant caching server is in use.`
- URL: https://kerbonlineinsurance-staging.vercel.app/
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/`
  - Method: `GET`
  - Parameter: ``
  - Attack: ``
  - Evidence: `Age: 0`
  - Other Info: `The presence of the 'Age' header indicates that a HTTP/1.1 compliant caching server is in use.`
- URL: https://kerbonlineinsurance-staging.vercel.app/account/policies
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/account/policies`
  - Method: `GET`
  - Parameter: ``
  - Attack: ``
  - Evidence: `Age: 0`
  - Other Info: `The presence of the 'Age' header indicates that a HTTP/1.1 compliant caching server is in use.`
- URL: https://kerbonlineinsurance-staging.vercel.app/robots.txt
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/robots.txt`
  - Method: `GET`
  - Parameter: ``
  - Attack: ``
  - Evidence: `Age: 0`
  - Other Info: `The presence of the 'Age' header indicates that a HTTP/1.1 compliant caching server is in use.`
- URL: https://kerbonlineinsurance-staging.vercel.app/sitemap.xml
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/sitemap.xml`
  - Method: `GET`
  - Parameter: ``
  - Attack: ``
  - Evidence: `Age: 0`
  - Other Info: `The presence of the 'Age' header indicates that a HTTP/1.1 compliant caching server is in use.`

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
- [ https://www.rfc-editor.org/rfc/rfc9110.html ](https://www.rfc-editor.org/rfc/rfc9110.html)

#### CWE Id: [ 525 ](https://cwe.mitre.org/data/definitions/525.html)

#### Source ID: 3

### [ Sec-Fetch-Dest Header is Missing ](https://www.zaproxy.org/docs/alerts/90005/)

##### Informational (High)

### Description

Specifies how and where the data would be used. For instance, if the value is audio, then the requested resource must be audio data and not any other type of resource.

- URL: https://kerbonlineinsurance-staging.vercel.app/account/policies
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/account/policies`
  - Method: `GET`
  - Parameter: `Sec-Fetch-Dest`
  - Attack: ``
  - Evidence: ``
  - Other Info: ``
- URL: https://kerbonlineinsurance-staging.vercel.app/robots.txt
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/robots.txt`
  - Method: `GET`
  - Parameter: `Sec-Fetch-Dest`
  - Attack: ``
  - Evidence: ``
  - Other Info: ``
- URL: https://kerbonlineinsurance-staging.vercel.app/sitemap.xml
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/sitemap.xml`
  - Method: `GET`
  - Parameter: `Sec-Fetch-Dest`
  - Attack: ``
  - Evidence: ``
  - Other Info: ``

Instances: 3

### Solution

Ensure that Sec-Fetch-Dest header is included in request headers.

### Reference

- [ https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Sec-Fetch-Dest ](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Sec-Fetch-Dest)

#### CWE Id: [ 352 ](https://cwe.mitre.org/data/definitions/352.html)

#### WASC Id: 9

#### Source ID: 3

### [ Sec-Fetch-Mode Header is Missing ](https://www.zaproxy.org/docs/alerts/90005/)

##### Informational (High)

### Description

Allows to differentiate between requests for navigating between HTML pages and requests for loading resources like images, audio etc.

- URL: https://kerbonlineinsurance-staging.vercel.app/account/policies
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/account/policies`
  - Method: `GET`
  - Parameter: `Sec-Fetch-Mode`
  - Attack: ``
  - Evidence: ``
  - Other Info: ``
- URL: https://kerbonlineinsurance-staging.vercel.app/robots.txt
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/robots.txt`
  - Method: `GET`
  - Parameter: `Sec-Fetch-Mode`
  - Attack: ``
  - Evidence: ``
  - Other Info: ``
- URL: https://kerbonlineinsurance-staging.vercel.app/sitemap.xml
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/sitemap.xml`
  - Method: `GET`
  - Parameter: `Sec-Fetch-Mode`
  - Attack: ``
  - Evidence: ``
  - Other Info: ``

Instances: 3

### Solution

Ensure that Sec-Fetch-Mode header is included in request headers.

### Reference

- [ https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Sec-Fetch-Mode ](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Sec-Fetch-Mode)

#### CWE Id: [ 352 ](https://cwe.mitre.org/data/definitions/352.html)

#### WASC Id: 9

#### Source ID: 3

### [ Sec-Fetch-Site Header is Missing ](https://www.zaproxy.org/docs/alerts/90005/)

##### Informational (High)

### Description

Specifies the relationship between request initiator's origin and target's origin.

- URL: https://kerbonlineinsurance-staging.vercel.app/account/policies
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/account/policies`
  - Method: `GET`
  - Parameter: `Sec-Fetch-Site`
  - Attack: ``
  - Evidence: ``
  - Other Info: ``
- URL: https://kerbonlineinsurance-staging.vercel.app/robots.txt
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/robots.txt`
  - Method: `GET`
  - Parameter: `Sec-Fetch-Site`
  - Attack: ``
  - Evidence: ``
  - Other Info: ``
- URL: https://kerbonlineinsurance-staging.vercel.app/sitemap.xml
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/sitemap.xml`
  - Method: `GET`
  - Parameter: `Sec-Fetch-Site`
  - Attack: ``
  - Evidence: ``
  - Other Info: ``

Instances: 3

### Solution

Ensure that Sec-Fetch-Site header is included in request headers.

### Reference

- [ https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Sec-Fetch-Site ](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Sec-Fetch-Site)

#### CWE Id: [ 352 ](https://cwe.mitre.org/data/definitions/352.html)

#### WASC Id: 9

#### Source ID: 3

### [ Sec-Fetch-User Header is Missing ](https://www.zaproxy.org/docs/alerts/90005/)

##### Informational (High)

### Description

Specifies if a navigation request was initiated by a user.

- URL: https://kerbonlineinsurance-staging.vercel.app/account/policies
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/account/policies`
  - Method: `GET`
  - Parameter: `Sec-Fetch-User`
  - Attack: ``
  - Evidence: ``
  - Other Info: ``
- URL: https://kerbonlineinsurance-staging.vercel.app/robots.txt
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/robots.txt`
  - Method: `GET`
  - Parameter: `Sec-Fetch-User`
  - Attack: ``
  - Evidence: ``
  - Other Info: ``
- URL: https://kerbonlineinsurance-staging.vercel.app/sitemap.xml
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/sitemap.xml`
  - Method: `GET`
  - Parameter: `Sec-Fetch-User`
  - Attack: ``
  - Evidence: ``
  - Other Info: ``

Instances: 3

### Solution

Ensure that Sec-Fetch-User header is included in user initiated requests.

### Reference

- [ https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Sec-Fetch-User ](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Sec-Fetch-User)

#### CWE Id: [ 352 ](https://cwe.mitre.org/data/definitions/352.html)

#### WASC Id: 9

#### Source ID: 3

### [ Session Management Response Identified ](https://www.zaproxy.org/docs/alerts/10112/)

##### Informational (Medium)

### Description

The given response has been identified as containing a session management token. The 'Other Info' field contains a set of header tokens that can be used in the Header Based Session Management Method. If the request is in a context which has a Session Management Method set to "Auto-Detect" then this rule will change the session management to use the tokens identified.

- URL: https://kerbonlineinsurance-staging.vercel.app/
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/`
  - Method: `GET`
  - Parameter: `__vdpl`
  - Attack: ``
  - Evidence: `__vdpl`
  - Other Info: `cookie:__vdpl`
- URL: https://kerbonlineinsurance-staging.vercel.app/account/claims
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/account/claims`
  - Method: `GET`
  - Parameter: `__vdpl`
  - Attack: ``
  - Evidence: `__vdpl`
  - Other Info: `cookie:__vdpl`
- URL: https://kerbonlineinsurance-staging.vercel.app/account/documents
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/account/documents`
  - Method: `GET`
  - Parameter: `__vdpl`
  - Attack: ``
  - Evidence: `__vdpl`
  - Other Info: `cookie:__vdpl`
- URL: https://kerbonlineinsurance-staging.vercel.app/account/policies
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/account/policies`
  - Method: `GET`
  - Parameter: `__vdpl`
  - Attack: ``
  - Evidence: `__vdpl`
  - Other Info: `cookie:__vdpl`
- URL: https://kerbonlineinsurance-staging.vercel.app/login
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/login`
  - Method: `GET`
  - Parameter: `__vdpl`
  - Attack: ``
  - Evidence: `__vdpl`
  - Other Info: `cookie:__vdpl`
- URL: https://kerbonlineinsurance-staging.vercel.app/login%3Fredirect=%252Faccount%252Fclaims
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/login (redirect)`
  - Method: `GET`
  - Parameter: `__vdpl`
  - Attack: ``
  - Evidence: `__vdpl`
  - Other Info: `cookie:__vdpl`

Instances: 6

### Solution

This is an informational alert rather than a vulnerability and so there is nothing to fix.

### Reference

- [ https://www.zaproxy.org/docs/desktop/addons/authentication-helper/session-mgmt-id/ ](https://www.zaproxy.org/docs/desktop/addons/authentication-helper/session-mgmt-id/)

#### Source ID: 3

### [ Storable but Non-Cacheable Content ](https://www.zaproxy.org/docs/alerts/10049/)

##### Informational (Medium)

### Description

The response contents are storable by caching components such as proxy servers, but will not be retrieved directly from the cache, without validating the request upstream, in response to similar requests from other users.

- URL: https://kerbonlineinsurance-staging.vercel.app
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app`
  - Method: `GET`
  - Parameter: ``
  - Attack: ``
  - Evidence: `max-age=0`
  - Other Info: ``
- URL: https://kerbonlineinsurance-staging.vercel.app/account/claims
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/account/claims`
  - Method: `GET`
  - Parameter: ``
  - Attack: ``
  - Evidence: `max-age=0`
  - Other Info: ``
- URL: https://kerbonlineinsurance-staging.vercel.app/account/policies
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/account/policies`
  - Method: `GET`
  - Parameter: ``
  - Attack: ``
  - Evidence: `max-age=0`
  - Other Info: ``
- URL: https://kerbonlineinsurance-staging.vercel.app/robots.txt
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/robots.txt`
  - Method: `GET`
  - Parameter: ``
  - Attack: ``
  - Evidence: `max-age=0`
  - Other Info: ``
- URL: https://kerbonlineinsurance-staging.vercel.app/sitemap.xml
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/sitemap.xml`
  - Method: `GET`
  - Parameter: ``
  - Attack: ``
  - Evidence: `max-age=0`
  - Other Info: ``

Instances: Systemic

### Solution

### Reference

- [ https://datatracker.ietf.org/doc/html/rfc7234 ](https://datatracker.ietf.org/doc/html/rfc7234)
- [ https://datatracker.ietf.org/doc/html/rfc7231 ](https://datatracker.ietf.org/doc/html/rfc7231)
- [ https://www.w3.org/Protocols/rfc2616/rfc2616-sec13.html ](https://www.w3.org/Protocols/rfc2616/rfc2616-sec13.html)

#### CWE Id: [ 524 ](https://cwe.mitre.org/data/definitions/524.html)

#### WASC Id: 13

#### Source ID: 3

### [ User Controllable HTML Element Attribute (Potential XSS) ](https://www.zaproxy.org/docs/alerts/10031/)

##### Informational (Low)

### Description

This check looks at user-supplied input in query string parameters and POST data to identify where certain HTML attribute values might be controlled. This provides hot-spot detection for XSS (cross-site scripting) that will require further review by a security analyst to determine exploitability.

- URL: https://kerbonlineinsurance-staging.vercel.app/quote%3Ftype=home
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/quote (type)`
  - Method: `GET`
  - Parameter: `type`
  - Attack: ``
  - Evidence: ``
  - Other Info: `User-controlled HTML attribute values were found. Try injecting special characters to see if XSS might be possible. The page at the following URL:

https://kerbonlineinsurance-staging.vercel.app/quote?type=home

appears to include user input in:
a(n) [input] tag [value] attribute

The user input found was:
type=home

The user-controlled value was:
home`

- URL: https://kerbonlineinsurance-staging.vercel.app/reviews%3Ftag=customer_service
  - Node Name: `https://kerbonlineinsurance-staging.vercel.app/reviews (tag)`
  - Method: `GET`
  - Parameter: `tag`
  - Attack: ``
  - Evidence: ``
  - Other Info: `User-controlled HTML attribute values were found. Try injecting special characters to see if XSS might be possible. The page at the following URL:

https://kerbonlineinsurance-staging.vercel.app/reviews?tag=customer_service

appears to include user input in:
a(n) [option] tag [value] attribute

The user input found was:
tag=customer_service

The user-controlled value was:
customer_service`

Instances: 2

### Solution

Validate all input and sanitize output it before writing to any HTML attributes.

### Reference

- [ https://cheatsheetseries.owasp.org/cheatsheets/Input_Validation_Cheat_Sheet.html ](https://cheatsheetseries.owasp.org/cheatsheets/Input_Validation_Cheat_Sheet.html)

#### CWE Id: [ 20 ](https://cwe.mitre.org/data/definitions/20.html)

#### WASC Id: 20

#### Source ID: 3
