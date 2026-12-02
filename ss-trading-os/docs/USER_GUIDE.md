# SS Trading OS: User guide

For Marc and Ihsan. Version of 2026-12-02 (Lean Release). Arabic version: [USER_GUIDE.ar.md](USER_GUIDE.ar.md).

## The five rules the app keeps for you

1. **No invented numbers.** A price or rate you did not see or get told stays empty and shows as "missing".
2. **Every price and rate has a source.** Pick one:
   - **QUOTED:** a real person told you. Say who, and when.
   - **SOURCED:** published. Paste the link and its date.
   - **ASSUMPTION:** our own estimate. Say who made it and why.
   - **ILLUSTRATIVE:** for planning only. It never enters the books.
3. **Nothing is converted without a stored rate.** Enter the day's rate first, then the Syrian pound or Lebanese pound amount.
4. **The books are never edited.** A mistake is reversed and entered again, so the history stays.
5. **Screen before you deal.** Every supplier, customer, carrier and money changer gets an OFAC check before money or goods move.

## Getting in

- **First time:** open the invite link the Owner sends you, choose a username and a password of at least 12 characters, then scan the QR code with an authenticator app (Google Authenticator, Microsoft Authenticator, 2FAS).
- **Save the 10 recovery codes** on paper. They are the only way back in if you lose your phone.
- **On a phone:** open the app's address in Chrome or Safari, then "Add to Home Screen". It works offline after the first visit.
- **Ctrl K (Cmd K on a Mac)** opens search from any page.

## Every day

| I want to | Go to | Works offline |
|---|---|---|
| See what needs doing today | Command Center | Partly (alerts and cash need the laptop) |
| Log a garage visit in 30 seconds | Visits, then "Log a visit" | Yes |
| Add a garage, shop, supplier or carrier | Contacts, then "New contact" | Yes |
| Send a WhatsApp message from a template | Open the contact, then WhatsApp | Yes (sending needs WhatsApp) |
| Log an expense with its receipt photo | Money, then "Log an expense" | Yes |
| Record a price seen on a shelf or told by a garage | Market prices, then "Log a price" | Yes |
| Enter today's exchange rate | Exchange rates, then "Add a rate" | Yes |

### Logging an expense
1. Choose the cash account it was paid from (for example "Damascus cash, SYP"). The currency follows the account.
2. Type the amount, the category, and what it was for.
3. For SYP or LBP the app picks the latest **parallel market** rate. Check its date. If there is no rate, add one first.
4. Take a photo of the receipt.
5. Save. The list shows "waiting to sync" until the phone reaches the laptop, then "in the books".

There is no category for payments to officials to look away. If a border or office asks for an unofficial payment, do not pay it from business money and tell your partner. It is a legal risk for both of us as US citizens.

### Moving money between our accounts
Money → Transfers: choose from, to and the amount, then **Send**. It shows as "in transit" until the person who receives it presses **Confirm received** and types the amount that actually arrived.
- **Same currency:** a shortfall is booked as a transfer fee.
- **Different currency (an exchange):** the gain or loss against the rate we carried it at is booked automatically.
- **Mistakes:** a wrong confirmation can be undone by the Owner. A transfer that never left can be cancelled.

## Compliance

- **Compliance → "Screen all due"** checks every party against the OFAC list. A "possible match" needs a person to decide: compare the names, open the official OFAC search, write the reason, then clear or confirm.
- A supplier cannot be moved to "screened", "approved" or "active" until its screening is clear.
- **Rescreening:**
  - The list is downloaded weekly.
  - Every party is rescreened every 90 days.
  - Changing a name or adding a contact person makes rescreening due at once.
- The app is a screening aid, not legal advice. Edge cases go to a US sanctions attorney.

## Books and partners (Owner and Partner)

- **Books:**
  - Profit and loss, balance sheet and trial balance are in USD, at the rate recorded on each transaction. The green "Books balance" badge means every check passed.
  - The Owner closes each month after counting cash. Locking a month is final.
- **Partners:**
  - Contributions and draws for each partner are recorded here.
  - The red "Partnership agreement: not signed" badge stays until the agreement is uploaded with its date and the six key terms. A Syrian lawyer must review it.
- **Tax:** the app does not work out tax. Questions about tax go to a CPA.

## When something looks wrong

| You see | Do this |
|---|---|
| A red "rejected" note on something you saved | Read the reason (for example "period closed", "needs an exchange rate"), fix it and save again |
| "Synced" never turns green | The laptop is off or not reachable. Keep working; it syncs later |
| "STALE" next to a price or rate | It is older than 30 days. Get a fresh one before relying on it |
| "Missing rate" | Enter the day's rate in Exchange rates |
| Lost phone | Sign in on another device with a recovery code, then Settings → Devices → revoke the lost phone |
