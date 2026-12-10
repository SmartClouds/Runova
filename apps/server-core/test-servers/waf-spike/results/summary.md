# WAF spike results

nginx limited to 1 CPU and 1 GiB, 1 worker, behind an nginx upstream that answers "ok". Latency in ms.

## debian-13-modsecurity

```
libmodsecurity3t64 3.0.14-1+deb13u2
nginx version: nginx/1.30.9
ModSecurity-nginx 1.0.4
CRS 4.31.0
```

| Scenario | nginx -t s | PSS idle MiB | PSS after load MiB | Container | Behaviour | Normal requests flagged |
|---|---|---|---|---|---|---|
| none | 0.168 | 3.9 | 4.2 | 4.777MiB |  |  |
| detect-pl1 | 0.722 | 46.7 | 49.2 | 47.2MiB | ok (sqli 200, excluded rules 200, excluded path 200, audit 1 942100,949110) | 1 of 15: editor post with html (941160) |
| detect-pl2 | 0.45 | 47.1 | 47.2 | 44.19MiB | ok (sqli 200, excluded rules 200, excluded path 200, audit 1 932240,942100,942130,942180,942330,942370,942390,942520,949110) | 8 of 15: name with apostrophe (932240); select from in a search (942260); one or two (942390); comment with bold (941320,942131); comment with a link (931130,941150,941320,942131,942520); editor post with html (931130,941150,941160,941320,941340,942131,942430,942520); code sample in a post (942180,942200,942260,942330,942480); json report (942440) |
| block-pl1 | 0.566 | 46.1 | 49.2 | 43.27MiB | ok (sqli 403, excluded rules 200, excluded path 200, audit 1 942100,949110) |  |
| block-pl2 | 0.542 | 46.2 | 48.6 | 46.48MiB | ok (sqli 403, excluded rules 200, excluded path 200, audit 1 932240,942100,942130,942180,942330,942370,942390,942520,949110) |  |
| shared-detect-pl2 | 0.606 | 46.8 | 46.8 | 47.32MiB | ok (sqli 200, excluded rules 200, excluded path 200, audit 1 932240,942100,942130,942180,942330,942370,942390,942520,949110) | 8 of 15: name with apostrophe (932240); select from in a search (942260); one or two (942390); comment with bold (941320,942131); comment with a link (931130,941150,941320,942131,942520); editor post with html (931130,941150,941160,941320,941340,942131,942430,942520); code sample in a post (942180,942200,942260,942330,942480); json report (942440) |
| shared-block-pl1 | 0.561 | 46.4 | 49.6 | 43.89MiB | ok (sqli 403, excluded rules 200, excluded path 200, audit 1 942100,949110) |  |
| shared-plain-site-next-to-waf | 0.436 | 46.3 |  | 44.74MiB | ok (sqli 403, excluded rules 200, excluded path 200, audit 1 942100,949110) |  |
| block-pl1-10-sites | 2.332 | 362.4 |  | 364.1MiB |  |  |
| shared-block-pl1-10-sites | 0.263 | 46.9 |  | 44.27MiB | ok (sqli 403, excluded rules 200, excluded path 200, audit 1 942100,949110) |  |
| block-pl1-2-workers | 0.332 | 47.1 |  | 44.27MiB |  |  |

A rule the engine cannot compile: `{"nginxTestExit": 0, "nginxTestSays": ["nginx: the configuration file /etc/nginx/nginx.conf syntax is ok", "nginx: configuration file /etc/nginx/nginx.conf test is successful"], "answer": "200", "errorLog": []}`

Hostile request in the audit log (shared-detect-pl2): `{"found": true, "validUtf8": false, "json": "parses only after replacing invalid UTF-8", "userAgentAsWritten": "\"},{\"ruleId\":\"1\"} \\ufffd\\ufffd \u0001\u001b[31m \\ufffd(", "xEvilAsWritten": "a\\\\b\"c\u007f"}`

| Scenario | Request | c | req/s | p50 | p95 | p99 |
|---|---|---|---|---|---|---|
| none | get | 1 | 3819.1 | 0.228 | 0.364 | 0.619 |
| none | get | 16 | 9716.9 | 1.34 | 3.498 | 8.426 |
| none | query | 1 | 3106.9 | 0.291 | 0.439 | 1.058 |
| none | query | 16 | 10632.0 | 1.349 | 2.594 | 4.842 |
| none | post1k | 1 | 1066.8 | 0.704 | 1.7 | 6.155 |
| none | post1k | 16 | 4383.7 | 2.048 | 11.87 | 25.441 |
| none | post16k | 1 | 651.7 | 1.307 | 2.733 | 6.732 |
| none | post16k | 16 | 1292.9 | 6.879 | 36.559 | 82.182 |
| detect-pl1 | get | 1 | 420.1 | 2.116 | 4.64 | 8.478 |
| detect-pl1 | get | 16 | 437.1 | 32.759 | 67.214 | 84.764 |
| detect-pl1 | query | 1 | 443.5 | 2.066 | 3.783 | 5.499 |
| detect-pl1 | query | 16 | 498.1 | 27.786 | 54.624 | 74.816 |
| detect-pl1 | post1k | 1 | 288.9 | 3.193 | 5.32 | 7.872 |
| detect-pl1 | post1k | 16 | 262.7 | 56.977 | 95.528 | 117.901 |
| detect-pl1 | post16k | 1 | 70.2 | 13.127 | 23.729 | 33.212 |
| detect-pl1 | post16k | 16 | 75.1 | 208.226 | 323.184 | 359.139 |
| block-pl1 | get | 1 | 319.6 | 2.778 | 6.488 | 11.83 |
| block-pl1 | get | 16 | 323.6 | 44.434 | 86.755 | 108.232 |
| block-pl1 | query | 1 | 258.0 | 3.378 | 8.425 | 13.668 |
| block-pl1 | query | 16 | 355.9 | 41.034 | 78.844 | 98.165 |
| block-pl1 | post1k | 1 | 228.8 | 3.846 | 9.049 | 14.737 |
| block-pl1 | post1k | 16 | 306.7 | 46.505 | 96.332 | 144.833 |
| block-pl1 | post16k | 1 | 93.4 | 9.75 | 16.227 | 22.461 |
| block-pl1 | post16k | 16 | 96.1 | 153.168 | 280.228 | 303.118 |
| block-pl2 | get | 1 | 412.7 | 2.323 | 3.772 | 5.319 |
| block-pl2 | get | 16 | 344.4 | 42.582 | 74.099 | 88.11 |
| block-pl2 | query | 1 | 244.7 | 3.804 | 6.289 | 9.409 |
| block-pl2 | query | 16 | 267.0 | 55.353 | 92.525 | 125.711 |
| block-pl2 | post1k | 1 | 168.5 | 5.277 | 9.986 | 14.764 |
| block-pl2 | post1k | 16 | 125.1 | 106.794 | 260.854 | 305.374 |
| block-pl2 | post16k | 1 | 32.4 | 27.249 | 47.762 | 80.967 |
| block-pl2 | post16k | 16 | 23.7 | 632.681 | 1056.477 | 1927.755 |
| shared-block-pl1 | get | 1 | 349.5 | 2.561 | 5.732 | 10.702 |
| shared-block-pl1 | get | 16 | 435.2 | 33.523 | 63.486 | 78.452 |
| shared-block-pl1 | query | 1 | 400.7 | 2.119 | 4.768 | 8.47 |
| shared-block-pl1 | query | 16 | 493.5 | 28.734 | 58.938 | 77.64 |
| shared-block-pl1 | post1k | 1 | 298.0 | 3.088 | 5.21 | 7.133 |
| shared-block-pl1 | post1k | 16 | 362.6 | 40.511 | 71.247 | 96.352 |
| shared-block-pl1 | post16k | 1 | 89.5 | 9.646 | 18.217 | 25.388 |
| shared-block-pl1 | post16k | 16 | 89.4 | 152.781 | 270.215 | 472.71 |
| shared-plain-site-next-to-waf | get | 16 | 14401.9 | 0.929 | 1.776 | 3.177 |
| shared-plain-site-next-to-waf | query | 16 | 14015.7 | 0.958 | 1.826 | 2.9 |
| shared-plain-site-next-to-waf | post1k | 16 | 10569.4 | 1.335 | 2.589 | 4.781 |
| shared-plain-site-next-to-waf | post16k | 16 | 3369.2 | 4.275 | 7.436 | 14.036 |

## rocky-9-modsecurity

```
libmodsecurity 3.0.17-1.el9
nginx version: nginx/1.30.9
ModSecurity-nginx 1.0.4
CRS 4.31.0
```

| Scenario | nginx -t s | PSS idle MiB | PSS after load MiB | Container | Behaviour | Normal requests flagged |
|---|---|---|---|---|---|---|
| none | 0.153 | 5.5 | 5.4 | 4.5MiB |  |  |
| detect-pl1 | 0.274 | 45.3 | 46.9 | 42.39MiB | ok (sqli 200, excluded rules 200, excluded path 200, audit 1 942100,949110) | 1 of 15: editor post with html (941160) |
| detect-pl2 | 0.93 | 44.5 | 44.5 | 43.54MiB | ok (sqli 200, excluded rules 200, excluded path 200, audit 1 932240,942100,942130,942180,942330,942370,942390,942520,949110) | 8 of 15: name with apostrophe (932240); select from in a search (942260); one or two (942390); comment with bold (941320,942131); comment with a link (931130,941150,941320,942131,942520); editor post with html (931130,941150,941160,941320,941340,942131,942430,942520); code sample in a post (942180,942200,942260,942330,942480); json report (942440) |
| block-pl1 | 0.332 | 44.8 | 46.3 | 41.77MiB | ok (sqli 403, excluded rules 200, excluded path 200, audit 1 942100,949110) |  |
| block-pl2 | 0.313 | 44.9 | 47.1 | 42.36MiB | ok (sqli 403, excluded rules 200, excluded path 200, audit 1 932240,942100,942130,942180,942330,942370,942390,942520,949110) |  |
| shared-detect-pl2 | 0.664 | 45.3 | 45.4 | 42.3MiB | ok (sqli 200, excluded rules 200, excluded path 200, audit 1 932240,942100,942130,942180,942330,942370,942390,942520,949110) | 8 of 15: name with apostrophe (932240); select from in a search (942260); one or two (942390); comment with bold (941320,942131); comment with a link (931130,941150,941320,942131,942520); editor post with html (931130,941150,941160,941320,941340,942131,942430,942520); code sample in a post (942180,942200,942260,942330,942480); json report (942440) |
| shared-block-pl1 | 0.908 | 44.7 | 47.3 | 42.36MiB | ok (sqli 403, excluded rules 200, excluded path 200, audit 1 942100,949110) |  |
| shared-plain-site-next-to-waf | 0.602 | 44.9 |  | 41.19MiB | ok (sqli 403, excluded rules 200, excluded path 200, audit 1 942100,949110) |  |
| block-pl1-10-sites | 1.486 | 335.8 |  | 338.4MiB |  |  |
| shared-block-pl1-10-sites | 0.664 | 45.4 |  | 43.03MiB | ok (sqli 403, excluded rules 200, excluded path 200, audit 1 942100,949110) |  |
| block-pl1-2-workers | 0.347 | 45.8 |  | 41.62MiB |  |  |

A rule the engine cannot compile: `{"nginxTestExit": 1, "nginxTestSays": ["nginx: [emerg] \"modsecurity_rules_file\" directive Rules error. File: /spike/conf/site1.rules. Line: 13. Column: 12. Invalid regular expression: (unbalanced  in /spike/conf/http.conf:7", "nginx: configuration file /etc/nginx/nginx.conf test failed"]}`

Hostile request in the audit log (shared-detect-pl2): `{"found": true, "validUtf8": true, "json": "parses", "userAgentAsWritten": "\"},{\"ruleId\":\"1\"} \\xff\\xfe \\x01\\x1b[31m \\xc3(", "xEvilAsWritten": "a\\\\b\"c\\x7f"}`

| Scenario | Request | c | req/s | p50 | p95 | p99 |
|---|---|---|---|---|---|---|
| none | get | 1 | 4281.8 | 0.212 | 0.324 | 0.472 |
| none | get | 16 | 14545.1 | 0.905 | 1.702 | 3.53 |
| none | query | 1 | 4055.1 | 0.203 | 0.363 | 0.732 |
| none | query | 16 | 11751.5 | 1.183 | 2.371 | 4.345 |
| none | post1k | 1 | 859.1 | 0.755 | 3.268 | 9.256 |
| none | post1k | 16 | 6062.2 | 1.888 | 6.718 | 13.215 |
| none | post16k | 1 | 865.4 | 0.983 | 1.959 | 4.21 |
| none | post16k | 16 | 3470.2 | 4.219 | 7.294 | 11.958 |
| detect-pl1 | get | 1 | 583.2 | 1.476 | 3.1 | 5.321 |
| detect-pl1 | get | 16 | 624.3 | 19.33 | 56.609 | 116.887 |
| detect-pl1 | query | 1 | 401.0 | 2.298 | 4.042 | 5.411 |
| detect-pl1 | query | 16 | 524.0 | 27.484 | 50.598 | 70.555 |
| detect-pl1 | post1k | 1 | 331.5 | 2.871 | 4.418 | 5.983 |
| detect-pl1 | post1k | 16 | 370.0 | 40.534 | 67.432 | 79.232 |
| detect-pl1 | post16k | 1 | 29.5 | 31.511 | 61.809 | 65.096 |
| detect-pl1 | post16k | 16 | 43.6 | 373.418 | 546.256 | 716.197 |
| block-pl1 | get | 1 | 256.5 | 3.178 | 8.907 | 13.722 |
| block-pl1 | get | 16 | 275.7 | 57.591 | 101.139 | 126.438 |
| block-pl1 | query | 1 | 162.4 | 4.566 | 14.787 | 16.13 |
| block-pl1 | query | 16 | 316.9 | 43.463 | 89.318 | 160.271 |
| block-pl1 | post1k | 1 | 196.7 | 4.481 | 9.688 | 16.28 |
| block-pl1 | post1k | 16 | 200.2 | 73.67 | 148.424 | 171.389 |
| block-pl1 | post16k | 1 | 84.5 | 9.847 | 21.237 | 29.197 |
| block-pl1 | post16k | 16 | 103.1 | 145.922 | 216.245 | 255.184 |
| block-pl2 | get | 1 | 246.6 | 3.506 | 8.142 | 15.082 |
| block-pl2 | get | 16 | 336.1 | 45.204 | 79.502 | 102.016 |
| block-pl2 | query | 1 | 92.0 | 8.585 | 18.024 | 29.561 |
| block-pl2 | query | 16 | 133.6 | 112.909 | 177.241 | 245.939 |
| block-pl2 | post1k | 1 | 65.5 | 13.989 | 30.214 | 33.393 |
| block-pl2 | post1k | 16 | 78.9 | 192.879 | 334.767 | 434.611 |
| block-pl2 | post16k | 1 | 14.7 | 63.493 | 111.237 | 140.718 |
| block-pl2 | post16k | 16 | 14.6 | 1027.726 | 2158.626 | 4979.619 |
| shared-block-pl1 | get | 1 | 233.7 | 3.283 | 10.189 | 14.495 |
| shared-block-pl1 | get | 16 | 387.1 | 37.046 | 76.185 | 96.169 |
| shared-block-pl1 | query | 1 | 298.2 | 3.098 | 5.586 | 10.776 |
| shared-block-pl1 | query | 16 | 355.5 | 41.928 | 83.567 | 103.136 |
| shared-block-pl1 | post1k | 1 | 227.6 | 3.714 | 8.067 | 14.643 |
| shared-block-pl1 | post1k | 16 | 124.3 | 129.332 | 201.155 | 263.578 |
| shared-block-pl1 | post16k | 1 | 69.3 | 13.18 | 24.369 | 35.31 |
| shared-block-pl1 | post16k | 16 | 59.6 | 240.993 | 474.161 | 693.357 |
| shared-plain-site-next-to-waf | get | 16 | 6279.0 | 1.572 | 8.663 | 15.869 |
| shared-plain-site-next-to-waf | query | 16 | 5897.9 | 1.494 | 9.825 | 17.886 |
| shared-plain-site-next-to-waf | post1k | 16 | 3611.0 | 2.018 | 16.313 | 33.784 |
| shared-plain-site-next-to-waf | post16k | 16 | 2705.7 | 4.589 | 13.958 | 27.351 |

## debian-13-coraza

```
libcoraza 1.8.1 (coraza v3.8.1, Go 1.27.5)
coraza-nginx 0.23.0
nginx version: nginx/1.30.9
CRS 4.31.0
```

| Scenario | nginx -t s | PSS idle MiB | PSS after load MiB | Container | Behaviour | Normal requests flagged |
|---|---|---|---|---|---|---|
| none | 0.527 | 3.6 | 3.8 | 15.93MiB |  |  |
| detect-pl1 | 0.194 | 58.8 | 74.9 | 46.16MiB | ok (sqli 200, excluded rules 200, excluded path 200, audit 1 942100,949110) | 1 of 15: editor post with html (941160) |
| detect-pl2 | 4.177 | 63.3 | 63.4 | 66.24MiB | ok (sqli 200, excluded rules 200, excluded path 200, audit 1 932240,942100,942130,942180,942330,942370,942390,942520,949110) | 8 of 15: name with apostrophe (932240); select from in a search (942260); one or two (942390); comment with bold (941320,942131); comment with a link (931130,941150,941320,942131,942520); editor post with html (931130,941150,941160,941320,941340,942131,942430,942520); code sample in a post (942180,942200,942260,942330,942480); json report (942440) |
| block-pl1 | 0.216 | 56.2 | 74.4 | 45.27MiB | ok (sqli 403, excluded rules 200, excluded path 200, audit 1 942100,949110) |  |
| block-pl2 | 0.206 | 59.4 | 76.6 | 48.5MiB | ok (sqli 403, excluded rules 200, excluded path 200, audit 1 932240,942100,942130,942180,942330,942370,942390,942520,949110) |  |
| shared-detect-pl2 | 0.24 | 61.5 | 61.5 | 50.42MiB | ok (sqli 200, excluded rules 200, excluded path 200, audit 1 932240,942100,942130,942180,942330,942370,942390,942520,949110) | 8 of 15: name with apostrophe (932240); select from in a search (942260); one or two (942390); comment with bold (941320,942131); comment with a link (931130,941150,941320,942131,942520); editor post with html (931130,941150,941160,941320,941340,942131,942430,942520); code sample in a post (942180,942200,942260,942330,942480); json report (942440) |
| shared-block-pl1 | 0.16 | 57.9 | 75.6 | 46.23MiB | ok (sqli 403, excluded rules 200, excluded path 200, audit 1 942100,949110) |  |
| shared-plain-site-next-to-waf | 0.181 | 60.4 |  | 49.26MiB | ok (sqli 403, excluded rules 200, excluded path 200, audit 1 942100,949110) |  |
| block-pl1-10-sites | 0.189 | 89.4 |  | 80.74MiB |  |  |
| shared-block-pl1-10-sites | 0.181 | 92.0 |  | 80.04MiB | ok (sqli 403, excluded rules 200, excluded path 200, audit 1 942100,949110) |  |
| block-pl1-2-workers | 0.189 | 100.8 |  | 88.8MiB |  |  |

A rule the engine cannot compile: `{"nginxTestExit": 0, "nginxTestSays": ["nginx: the configuration file /etc/nginx/nginx.conf syntax is ok", "nginx: configuration file /etc/nginx/nginx.conf test is successful"], "answer": "000", "errorLog": ["57#57: coraza: failed to create WAF: invalid WAF config from file: failed to parse string: failed to compile the directive \"secrule\": error parsing regexp: missing closing ): `(?sm)(unbalanced`", "57#57: coraza: failed to build loc WAF in worker", "56#56: worker process 57 exited with fatal code 2 and cannot be respawned"]}`

Hostile request in the audit log (shared-detect-pl2): `{"found": true, "validUtf8": true, "json": "parses", "userAgentAsWritten": "\"},{\"ruleId\":\"1\"} \\ufffd\\ufffd \u0001\u001b[31m \\ufffd(", "xEvilAsWritten": "a\\\\b\"c\u007f"}`

| Scenario | Request | c | req/s | p50 | p95 | p99 |
|---|---|---|---|---|---|---|
| none | get | 1 | 3098.2 | 0.288 | 0.45 | 1.127 |
| none | get | 16 | 11506.7 | 1.203 | 2.335 | 4.844 |
| none | query | 1 | 3000.6 | 0.289 | 0.463 | 1.319 |
| none | query | 16 | 10274.7 | 1.312 | 2.894 | 7.16 |
| none | post1k | 1 | 1601.4 | 0.52 | 0.862 | 1.693 |
| none | post1k | 16 | 6667.4 | 1.783 | 5.643 | 11.894 |
| none | post16k | 1 | 1044.4 | 0.825 | 1.471 | 3.063 |
| none | post16k | 16 | 2953.9 | 4.816 | 9.534 | 16.663 |
| detect-pl1 | get | 1 | 193.3 | 2.701 | 12.838 | 21.251 |
| detect-pl1 | get | 16 | 214.8 | 69.137 | 118.123 | 154.617 |
| detect-pl1 | query | 1 | 111.0 | 5.698 | 16.795 | 39.144 |
| detect-pl1 | query | 16 | 113.6 | 135.13 | 208.08 | 498.301 |
| detect-pl1 | post1k | 1 | 26.9 | 35.22 | 55.795 | 98.557 |
| detect-pl1 | post1k | 16 | 27.2 | 565.113 | 859.627 | 2005.802 |
| detect-pl1 | post16k | 1 | 2.2 | 443.162 | 647.685 | 698.708 |
| detect-pl1 | post16k | 16 | 2.8 | 3962.992 | 7122.55 | 7122.55 |
| block-pl1 | get | 1 | 395.5 | 2.115 | 5.845 | 11.764 |
| block-pl1 | get | 16 | 507.2 | 26.696 | 59.348 | 78.501 |
| block-pl1 | query | 1 | 370.1 | 2.319 | 4.885 | 11.192 |
| block-pl1 | query | 16 | 434.5 | 30.804 | 83.182 | 122.5 |
| block-pl1 | post1k | 1 | 44.4 | 21.147 | 38.359 | 50.308 |
| block-pl1 | post1k | 16 | 61.2 | 238.998 | 443.626 | 877.726 |
| block-pl1 | post16k | 1 | 5.4 | 179.709 | 319.201 | 371.234 |
| block-pl1 | post16k | 16 | 5.4 | 1972.318 | 8049.882 | 8050.368 |
| block-pl2 | get | 1 | 537.7 | 1.655 | 3.14 | 5.623 |
| block-pl2 | get | 16 | 446.3 | 31.957 | 67.42 | 82.041 |
| block-pl2 | query | 1 | 263.0 | 3.078 | 8.647 | 13.792 |
| block-pl2 | query | 16 | 309.1 | 45.172 | 97.447 | 114.348 |
| block-pl2 | post1k | 1 | 51.1 | 17.598 | 31.413 | 42.038 |
| block-pl2 | post1k | 16 | 52.2 | 293.41 | 473.935 | 569.8 |
| block-pl2 | post16k | 1 | 2.9 | 330.791 | 462.217 | 466.968 |
| block-pl2 | post16k | 16 | 3.4 | 2713.728 | 7060.81 | 7060.81 |
| shared-block-pl1 | get | 1 | 671.4 | 1.184 | 2.821 | 6.192 |
| shared-block-pl1 | get | 16 | 669.3 | 20.676 | 49.576 | 78.694 |
| shared-block-pl1 | query | 1 | 398.0 | 2.188 | 4.49 | 7.842 |
| shared-block-pl1 | query | 16 | 478.3 | 29.379 | 65.516 | 92.331 |
| shared-block-pl1 | post1k | 1 | 88.3 | 10.374 | 17.166 | 21.697 |
| shared-block-pl1 | post1k | 16 | 97.8 | 158.502 | 226.868 | 249.204 |
| shared-block-pl1 | post16k | 1 | 6.1 | 144.471 | 277.299 | 435.97 |
| shared-block-pl1 | post16k | 16 | 7.3 | 1765.664 | 6229.285 | 7993.186 |
| shared-plain-site-next-to-waf | get | 16 | 13142.0 | 1.004 | 2.01 | 3.9 |
| shared-plain-site-next-to-waf | query | 16 | 10400.1 | 1.366 | 2.677 | 5.463 |
| shared-plain-site-next-to-waf | post1k | 16 | 8505.3 | 1.639 | 3.212 | 6.505 |
| shared-plain-site-next-to-waf | post16k | 16 | 2410.5 | 5.587 | 13.246 | 21.464 |

## rocky-9-coraza

```
libcoraza 1.8.1 (coraza v3.8.1, Go 1.27.5)
coraza-nginx 0.23.0
nginx version: nginx/1.30.9
CRS 4.31.0
```

| Scenario | nginx -t s | PSS idle MiB | PSS after load MiB | Container | Behaviour | Normal requests flagged |
|---|---|---|---|---|---|---|
| none | 0.174 | 5.5 | 5.7 | 10.95MiB |  |  |
| detect-pl1 | 0.201 | 59.0 | 76.3 | 47.69MiB | ok (sqli 200, excluded rules 200, excluded path 200, audit 1 942100,949110) | 1 of 15: editor post with html (941160) |
| detect-pl2 | 2.022 | 62.5 | 62.4 | 51.3MiB | ok (sqli 200, excluded rules 200, excluded path 200, audit 1 932240,942100,942130,942180,942330,942370,942390,942520,949110) | 8 of 15: name with apostrophe (932240); select from in a search (942260); one or two (942390); comment with bold (941320,942131); comment with a link (931130,941150,941320,942131,942520); editor post with html (931130,941150,941160,941320,941340,942131,942430,942520); code sample in a post (942180,942200,942260,942330,942480); json report (942440) |
| block-pl1 | 0.183 | 62.0 | 77.2 | 49.55MiB | ok (sqli 403, excluded rules 200, excluded path 200, audit 1 942100,949110) |  |
| block-pl2 | 0.198 | 61.1 | 76.4 | 47.71MiB | ok (sqli 403, excluded rules 200, excluded path 200, audit 1 932240,942100,942130,942180,942330,942370,942390,942520,949110) |  |
| shared-detect-pl2 | 0.21 | 59.4 | 59.4 | 63.27MiB | ok (sqli 200, excluded rules 200, excluded path 200, audit 1 932240,942100,942130,942180,942330,942370,942390,942520,949110) | 8 of 15: name with apostrophe (932240); select from in a search (942260); one or two (942390); comment with bold (941320,942131); comment with a link (931130,941150,941320,942131,942520); editor post with html (931130,941150,941160,941320,941340,942131,942430,942520); code sample in a post (942180,942200,942260,942330,942480); json report (942440) |
| shared-block-pl1 | 0.22 | 64.4 | 76.9 | 53.29MiB | ok (sqli 403, excluded rules 200, excluded path 200, audit 1 942100,949110) |  |
| shared-plain-site-next-to-waf | 0.229 | 64.1 |  | 55.86MiB | ok (sqli 403, excluded rules 200, excluded path 200, audit 1 942100,949110) |  |
| block-pl1-10-sites | 0.191 | 91.1 |  | 80.99MiB |  |  |
| shared-block-pl1-10-sites | 0.223 | 89.7 |  | 76.58MiB | ok (sqli 403, excluded rules 200, excluded path 200, audit 1 942100,949110) |  |
| block-pl1-2-workers | 0.208 | 103.3 |  | 90.43MiB |  |  |

A rule the engine cannot compile: `{"nginxTestExit": 0, "nginxTestSays": ["nginx: the configuration file /etc/nginx/nginx.conf syntax is ok", "nginx: configuration file /etc/nginx/nginx.conf test is successful"], "answer": "000", "errorLog": ["54#54: coraza: failed to create WAF: invalid WAF config from file: failed to parse string: failed to compile the directive \"secrule\": error parsing regexp: missing closing ): `(?sm)(unbalanced`", "54#54: coraza: failed to build loc WAF in worker", "53#53: worker process 54 exited with fatal code 2 and cannot be respawned"]}`

Hostile request in the audit log (shared-detect-pl2): `{"found": true, "validUtf8": true, "json": "parses", "userAgentAsWritten": "\"},{\"ruleId\":\"1\"} \\ufffd\\ufffd \u0001\u001b[31m \\ufffd(", "xEvilAsWritten": "a\\\\b\"c\u007f"}`

| Scenario | Request | c | req/s | p50 | p95 | p99 |
|---|---|---|---|---|---|---|
| none | get | 1 | 3270.5 | 0.267 | 0.438 | 1.022 |
| none | get | 16 | 14515.1 | 0.969 | 1.733 | 2.48 |
| none | query | 1 | 3840.6 | 0.232 | 0.372 | 0.599 |
| none | query | 16 | 13369.4 | 0.955 | 2.065 | 3.754 |
| none | post1k | 1 | 1599.1 | 0.548 | 0.94 | 1.938 |
| none | post1k | 16 | 8458.9 | 1.612 | 3.658 | 6.994 |
| none | post16k | 1 | 769.4 | 1.138 | 2.126 | 4.97 |
| none | post16k | 16 | 2737.4 | 5.159 | 10.452 | 15.354 |
| detect-pl1 | get | 1 | 188.3 | 2.648 | 12.844 | 21.823 |
| detect-pl1 | get | 16 | 231.0 | 63.932 | 107.182 | 119.314 |
| detect-pl1 | query | 1 | 121.4 | 4.838 | 17.27 | 31.334 |
| detect-pl1 | query | 16 | 149.9 | 103.74 | 144.99 | 208.01 |
| detect-pl1 | post1k | 1 | 25.8 | 34.598 | 58.862 | 71.859 |
| detect-pl1 | post1k | 16 | 33.4 | 478.376 | 608.597 | 1063.96 |
| detect-pl1 | post16k | 1 | 2.1 | 473.892 | 682.816 | 682.816 |
| detect-pl1 | post16k | 16 | 3.1 | 2938.996 | 7361.217 | 7361.217 |
| block-pl1 | get | 1 | 849.6 | 0.991 | 2.198 | 3.099 |
| block-pl1 | get | 16 | 1077.7 | 12.222 | 28.473 | 44.292 |
| block-pl1 | query | 1 | 508.3 | 1.748 | 3.365 | 5.084 |
| block-pl1 | query | 16 | 387.4 | 31.714 | 86.814 | 108.411 |
| block-pl1 | post1k | 1 | 59.8 | 14.243 | 32.28 | 50.74 |
| block-pl1 | post1k | 16 | 84.0 | 175.85 | 277.866 | 371.398 |
| block-pl1 | post16k | 1 | 3.9 | 258.589 | 393.316 | 470.64 |
| block-pl1 | post16k | 16 | 5.1 | 2873.207 | 9928.831 | 9929.547 |
| block-pl2 | get | 1 | 500.6 | 1.652 | 3.612 | 8.311 |
| block-pl2 | get | 16 | 436.0 | 31.896 | 69.274 | 90.539 |
| block-pl2 | query | 1 | 195.9 | 4.392 | 11.551 | 16.057 |
| block-pl2 | query | 16 | 245.6 | 61.569 | 112.705 | 150.449 |
| block-pl2 | post1k | 1 | 43.8 | 19.098 | 41.689 | 59.976 |
| block-pl2 | post1k | 16 | 33.0 | 470.556 | 801.764 | 870.45 |
| block-pl2 | post16k | 1 | 3.0 | 326.948 | 501.162 | 552.525 |
| block-pl2 | post16k | 16 | 3.4 | 3087.448 | 6703.163 | 6703.163 |
| shared-block-pl1 | get | 1 | 308.6 | 2.36 | 9.145 | 15.058 |
| shared-block-pl1 | get | 16 | 635.9 | 19.928 | 55.202 | 69.872 |
| shared-block-pl1 | query | 1 | 342.1 | 2.102 | 7.29 | 14.213 |
| shared-block-pl1 | query | 16 | 285.6 | 53.676 | 110.535 | 139.693 |
| shared-block-pl1 | post1k | 1 | 75.9 | 11.0 | 23.934 | 33.486 |
| shared-block-pl1 | post1k | 16 | 74.4 | 192.132 | 360.592 | 386.542 |
| shared-block-pl1 | post16k | 1 | 4.1 | 247.264 | 366.936 | 386.583 |
| shared-block-pl1 | post16k | 16 | 6.3 | 2223.949 | 7621.191 | 9567.982 |
| shared-plain-site-next-to-waf | get | 16 | 8481.8 | 1.464 | 4.03 | 12.304 |
| shared-plain-site-next-to-waf | query | 16 | 4975.0 | 1.721 | 12.253 | 26.843 |
| shared-plain-site-next-to-waf | post1k | 16 | 8333.6 | 1.66 | 3.575 | 7.133 |
| shared-plain-site-next-to-waf | post16k | 16 | 2824.3 | 4.957 | 10.553 | 17.795 |

