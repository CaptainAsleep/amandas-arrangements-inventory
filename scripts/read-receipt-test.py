#!/usr/bin/env python3
"""
Re-reads a saved receipt's photos with the app's reading instructions, from
Google Cloud Shell, as the signed-in account. Read-only: nothing is changed.

  curl -s https://raw.githubusercontent.com/CaptainAsleep/amandas-arrangements-inventory/main/scripts/read-receipt-test.py | python3 - RECEIPT_ID

RECEIPT_ID is the last part of the receipt's address in the app
(.../receipts/RECEIPT_ID). Keep RULES in step with src/media/readReceipt.ts.
"""
import base64, json, subprocess, sys, urllib.request

PROJECT = "aa-inventory"
BUCKET = "aa-inventory.firebasestorage.app"
MODEL = "gemini-3.8-flash"

RULES = """Read only what is printed.
List every purchased item line with its item number, description, quantity, unit price, any sale/regular price, any discount on that line, and the line amount.
Lines printed under an item (a sale or discount note, or a quantity line like "4 @ 2.99 each") belong to that item; they are not separate items.
"4 @ 2.99 each" means quantity 4 and unit price 2.99; the line amount is the total for all 4.
A sale shown as a regular price minus a discount, like "Christmas 50% ($19.99 - $10.00)", is already taken off the price charged: put the regular per-unit price (19.99) in regularPrice, the per-unit price actually charged in unitPrice, and leave discount null.
Use discount only for an amount subtracted after the line amount, such as a coupon line with a minus amount printed under the item.
If a receipt prints only a department code and department name for an item, use those as the item number and description.
Use null for anything you can't read clearly rather than guessing. Dates must be YYYY-MM-DD."""


def prompt(n):
    what = (
        f"These {n} photos are consecutive sections of ONE long store receipt, top to bottom, photographed separately. "
        "Neighboring sections overlap a little, so the same line can appear at the bottom of one photo and the top of the next: "
        "list each printed line only once, in receipt order."
        if n > 1
        else "This is a photo of a store receipt."
    )
    return what + "\nReturn the store name, the store's city and state, the purchase date, and the subtotal, receipt-level discount, sales tax and total.\n" + RULES


def call(url, token, body=None):
    req = urllib.request.Request(url, json.dumps(body).encode() if body else None, {"Authorization": "Bearer " + token, "Content-Type": "application/json"})
    return json.load(urllib.request.urlopen(req))


def main():
    if len(sys.argv) < 2:
        sys.exit("Give the receipt id: ... | python3 - RECEIPT_ID")
    rid = sys.argv[1].strip().rstrip("/").split("/")[-1]
    token = subprocess.check_output(["gcloud", "auth", "print-access-token"]).decode().strip()
    doc = call(f"https://firestore.googleapis.com/v1/projects/{PROJECT}/databases/(default)/documents/receipts/{rid}", token)
    files = [f["mapValue"]["fields"] for f in doc["fields"].get("files", {}).get("arrayValue", {}).get("values", [])]
    if not files:
        sys.exit("That receipt has no photos.")
    parts = []
    for f in files:
        path, mime = f["original"]["stringValue"], f["contentType"]["stringValue"]
        data = subprocess.check_output(["gcloud", "storage", "cat", f"gs://{BUCKET}/{path}"])
        parts.append({"inlineData": {"mimeType": mime, "data": base64.b64encode(data).decode()}})
    print(f"Reading {len(parts)} page(s) of {doc['fields'].get('retailer', {}).get('stringValue', '?')}…", flush=True)
    n = lambda t: {"type": t, "nullable": True}
    schema = {"type": "OBJECT", "properties": {
        "store": n("STRING"), "location": n("STRING"), "date": n("STRING"), "subtotal": n("NUMBER"), "discount": n("NUMBER"), "tax": n("NUMBER"), "total": n("NUMBER"),
        "items": {"type": "ARRAY", "items": {"type": "OBJECT", "required": ["description"], "properties": {
            "itemNumber": n("STRING"), "description": {"type": "STRING"}, "quantity": n("INTEGER"), "unitPrice": n("NUMBER"),
            "regularPrice": n("NUMBER"), "discount": n("NUMBER"), "lineTotal": n("NUMBER")}}}}}
    body = {"contents": [{"role": "user", "parts": [{"text": prompt(len(parts))}] + parts}],
            "generationConfig": {"responseMimeType": "application/json", "temperature": 0, "responseSchema": schema}}
    try:
        r = call(f"https://aiplatform.googleapis.com/v1/projects/{PROJECT}/locations/global/publishers/google/models/{MODEL}:generateContent", token, body)
    except urllib.error.HTTPError as e:
        sys.exit(f"ERROR {e.code} {e.read().decode()[:500]}")
    j = json.loads(r["candidates"][0]["content"]["parts"][0]["text"])
    print("HEADER", j.get("store"), "|", j.get("location"), "|", j.get("date"), "| sub", j.get("subtotal"), "| disc", j.get("discount"), "| tax", j.get("tax"), "| total", j.get("total"))
    for i in j.get("items", []):
        print("ITEM", i.get("itemNumber"), "|", i.get("description"), "| qty", i.get("quantity"), "| unit", i.get("unitPrice"),
              "| reg", i.get("regularPrice"), "| disc", i.get("discount"), "| line", i.get("lineTotal"))


main()
