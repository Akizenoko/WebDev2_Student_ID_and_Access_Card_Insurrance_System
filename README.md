# WMSU Student ID and Access Card System

Web portal for student ID applications, validation, card handover, and campus access. Each student receives one university ID that also serves as their access card.

## How the process works

1. **Register:** Enter student and college details, choose a degree program, upload a current COR image, and verify the email with an OTP. Registration accepts active email addresses; login uses email and password without an OTP.
2. **Apply:** Submit a new ID or renewal. The system blocks duplicate or overlapping requests. Lost or damaged cards use the reissuance form and require supporting documents.
3. **Review:** An administrator or validator checks the application and COR, captures the official ID photo, then moves the request through review. Rejection and correction decisions require a written reason.
4. **Prepare for pickup:** Staff marks the request ready. The student receives a notification that says **Ready for Pickup**.
5. **Release the ID:** At handover, staff taps the blank card on the RFID reader. The card UID is saved to the student's ID record.
6. **Request activation:** The student requests access activation from **My card**. The request notifies administrators and validators.
7. **Confirm pickup and activate:** Staff selects the requested card, sets access status to active, and taps that same physical ID on the reader. The UID must match the one saved at release. The server rejects activation without a matching tap or pending request.
8. **Use campus access:** Scans are checked against card status, activation, validity, facility status, and the card's facility permissions. Attempts are logged.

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
