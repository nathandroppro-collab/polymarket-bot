import asyncio
import time
import aiohttp
import csv
from datetime import datetime
from polymarket import AsyncPublicClient

inventory = {}
btc_open_prices = {}

def get_5m_slugs():
    now = int(time.time())
    current_start = now - (now % 300)
    next_start = current_start + 300
    return f"btc-updown-5m-{current_start}", f"btc-updown-5m-{next_start}", current_start

async def get_btc_price():
    url = "https://api.kraken.com/0/public/Ticker?pair=XBTUSD"
    async with aiohttp.ClientSession() as session:
        async with session.get(url, timeout=10) as resp:
            data = await resp.json()
            return float(data["result"]["XXBTZUSD"]["c"][0])

def calculate_executable_edge(fair_prob, ask, fees=0.006, slippage=0.005, buffer=0.009):
    return fair_prob - ask - (fees + slippage + buffer)

def improved_fair_value(time_remaining, btc_change=0.0):
    if time_remaining <= 30:
        base = 0.50
    elif time_remaining <= 90:
        base = 0.52
    elif time_remaining <= 180:
        base = 0.54
    else:
        base = 0.57
    adjustment = max(-0.10, min(0.10, btc_change * 6))
    return max(0.05, min(0.95, base + adjustment))

def log_paper_trade(slug, side, price, edge, fair, time_remaining, count, btc_change):
    with open("paper_trades.csv", "a", newline="") as f:
        writer = csv.writer(f)
        if f.tell() == 0:
            writer.writerow(["time", "slug", "side", "price", "edge", "fair", "time_left", "count", "btc_change"])
        writer.writerow([datetime.now().isoformat(), slug, side, price, round(edge,4), round(fair,3), int(time_remaining), count, round(btc_change*100,3)])

def get_required_edge(slug, side):
    count = inventory.get(slug, {}).get(side, 0)
    return [0.025, 0.04, 0.06, 0.10][min(count, 3)]

def can_buy(slug, side):
    return inventory.get(slug, {}).get(side, 0) < 4

def record_buy(slug, side):
    if slug not in inventory:
        inventory[slug] = {"UP": 0, "DOWN": 0}
    inventory[slug][side] += 1
    return inventory[slug][side]

async def analyze_market(client, slug, label, window_start, btc_price):
    print(f"\n=== {label} ===")
    try:
        market = await client.get_market(slug=slug)
        now = time.time()
        time_remaining = max(0, (window_start + 300) - now)
        print(f"Temps restant: {time_remaining:.0f}s")

        if time_remaining < 30:
            print("Trop peu de temps")
            return

        if slug not in btc_open_prices:
            btc_open_prices[slug] = btc_price
        btc_change = (btc_price - btc_open_prices[slug]) / btc_open_prices[slug]

        up_token = market.outcomes.yes.token_id
        down_token = market.outcomes.no.token_id

        book_up = await client.get_order_book(asset_id=up_token)
        book_down = await client.get_order_book(asset_id=down_token)

        ask_up = min((float(a.price) for a in book_up.asks), default=None)
        ask_down = min((float(a.price) for a in book_down.asks), default=None)

        fair_up = improved_fair_value(time_remaining, btc_change)
        fair_down = 1 - fair_up

        if ask_up and can_buy(slug, "UP"):
            edge = calculate_executable_edge(fair_up, ask_up)
            if edge >= get_required_edge(slug, "UP"):
                count = record_buy(slug, "UP")
                print(f"BUY UP @ {ask_up:.3f} (edge {edge:.3f})")
                log_paper_trade(slug, "UP", ask_up, edge, fair_up, time_remaining, count, btc_change)

        if ask_down and can_buy(slug, "DOWN"):
            edge = calculate_executable_edge(fair_down, ask_down)
            if edge >= get_required_edge(slug, "DOWN"):
                count = record_buy(slug, "DOWN")
                print(f"BUY DOWN @ {ask_down:.3f} (edge {edge:.3f})")
                log_paper_trade(slug, "DOWN", ask_down, edge, fair_down, time_remaining, count, btc_change)

    except Exception as e:
        print(f"Erreur: {e}")

async def main():
    print("BOT PAPER BTC 5M - Ctrl+C pour arrêter")
    while True:
        try:
            current_slug, next_slug, current_start = get_5m_slugs()
            btc = await get_btc_price()
            print(f"\n[{datetime.now().strftime('%H:%M:%S')}] BTC: ${btc:,.0f}")
            async with AsyncPublicClient() as client:
                await analyze_market(client, current_slug, "ACTUEL", current_start, btc)
                await analyze_market(client, next_slug, "SUIVANT", current_start + 300, btc)
            await asyncio.sleep(15)
        except KeyboardInterrupt:
            break
        except Exception as e:
            print(f"Erreur: {e}")
            await asyncio.sleep(10)

if __name__ == "__main__":
    asyncio.run(main())