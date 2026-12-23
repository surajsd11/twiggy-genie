# Five-minute demo

1. Start with a new user, Bengaluru, vegetarian, no peanuts, a sample delivery address and a ₹900 budget.
2. Ask “something nice” and show the clarification. Ask “spicy paneer”. Inspect the trace and choose “add the second one”. Try “make it two”, followed by “swap the paneer for something less spicy”. The replacement must fit the same restaurant and budget.
3. Decline a preview. Review again, approve and track the order. The first status change takes 30 seconds. Ask “my usual” to retrieve an eligible past selection. Cancellation is available before preparation.
4. Show the shared bag in a private window. Contributions must respect both profiles. A contribution invalidates the previous approval. Demonstrate Hinglish with “teekha veg 500 ke andar bina moongfali” and “dusra wala add karo”.
5. Run `npm run test:inspector` with the optional Node client dependencies, then `python evaluate.py`. Compare the recorded hybrid and local runs at /results.html.

## Walkthrough questions

**Why keep confirmation IDs in code?** A generated model answer cannot prove that a price, address or bag is current. The commerce transaction verifies ownership, expiry and one-time use. The model never gets the web placement credential.

**When does Genie ask instead of act?** A quantity change without a target, several possible lines, an unsupported restriction or a missing address should stop the write. User approval is required after showing the preview.

**What failed during development?** “Veg under 30 minutes” originally produced a ₹29 budget. The price matcher consumed the time expression. A negative lookahead now excludes minute units. The regression test in tests/eval.js checks time and multiple excluded allergens together. This was a development failure outside the final recorded 40-case run.

**Which results are limited?** The included requests repeat intent patterns across cities. They do not establish general language coverage. Live model rate limits trigger local fallback. In particular, the Pune office order is refused under the stored ₹400 budget. A separate valid high-value cart tests double approval.

