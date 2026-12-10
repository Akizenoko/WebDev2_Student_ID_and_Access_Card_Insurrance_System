# WMSU Student ID and Access Card System

Web portal for student ID applications, validation, card handover, and campus access. Each student receives one university ID that also serves as their access card.

## How the process works

1. **Register:** Enter student and college details, choose a degree program, upload a current COR image, and verify a @wmsu.edu.ph email with an OTP. Login uses email and password without an OTP.
2. **UPRESS photo:** After email verification, active admins and validators receive a photo request notification. Newly registered students must visit UPRESS for staff to capture their official ID photo. The dashboard stays locked until it is saved.
3. **Apply:** Submit a new ID or renewal. The New ID application uses the saved UPRESS photo. The system blocks duplicate or overlapping requests. Lost or damaged cards use the reissuance form and require supporting documents.
4. **Review:** An administrator or validator checks the application and COR, then moves the request through review. Rejection and correction decisions require a written reason.
5. **Prepare for pickup:** Staff marks the request ready. The student receives a notification that says **Ready for Pickup**.
6. **Release the ID:** At handover, staff taps the blank card on the RFID reader. The card UID is saved to the student's ID record.
7. **Request activation:** The student requests access activation from **My card**. The request notifies administrators and validators.
8. **Confirm pickup and activate:** Staff selects the requested card, sets access status to active, and taps that same physical ID on the reader. The UID must match the one saved at release. The server rejects activation without a matching tap or pending request.
9. **Use campus access:** Scans are checked against card status, activation, validity, facility status, and the card's facility permissions. Attempts are logged.

## Staff tools

- Application queue filters: status, college, year level, and submission date range.
- Card registry filters: college, year level, and card status.
- CSV application export filters: college, status, request type, and date range.
- Reports include application submissions today, using the Asia/Manila calendar date.
- Administrators can create validator accounts from **Accounts**. Use a work email, employee number, office, and a password of at least 12 characters.

## Current scope

- Email OTP verifies registration. Login OTP is not enabled.
- The portal currently uses its light appearance; there is no light/dark mode switch.
- The RFID reader interface expects a reader that types the card UID into the focused field.

See [database/README.md](database/README.md) for database setup, role permissions, detailed lifecycle rules, and manual QA steps.

## Email delivery

Registration OTP email uses Brevo when `BREVO_API_KEY` and `EMAIL_USER` are set. Otherwise it uses Gmail with `EMAIL_USER` and a Google app password in `EMAIL_APP_PASSWORD`. Deployments that block Gmail SMTP can use a transactional provider by setting `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, and `SMTP_PASSWORD`; generic SMTP is selected when `SMTP_HOST` is set. `EMAIL_USER` is the sender address for Brevo, while SMTP uses `SMTP_USER` as the sender.

For a presentation, set `ALLOW_OTP_FALLBACK=true` in the server environment and restart the server. The fallback is used only if OTP email delivery fails; only then does the API return `emailFallback: true` and `devOtp`, which the verification screen labels as an emergency code. When email delivery succeeds, the OTP is sent by email and is never returned to or shown in the browser. Leave the flag `false` outside the demo.
