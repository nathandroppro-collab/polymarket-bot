import asyncio
import time
from datetime import datetime, timezone
from polymarket import AsyncPublicClient

def get_current_5m_slug():
    now = int(time.time())
    window_start = now - (now % 300)
    return f"btc-updown-5m-{window_start}"

def calculate_executable_edge(fair_prob, expected_avg_fill, fees=0.006, slippage=0.005, uncertainty_buffer=0.009):
    total_friction = fees + slippage + uncertainty_buffer
    return fair_prob - expected_avg_fill - total_friction

async def main():
    slug = get_current_5m_slug()
    print(f"Marché : {slug}\n")

    async with AsyncPublicClient() as client:
        market = await client.get_market(slug=slug)
        up_token = market.outcomes.yes.token_id
        down_token = market.outcomes.no.token_id

        book_up = await client.get_order_book(asset_id=up_token)
        book_down = await client.get_order_book(asset_id=down_token)

        best_ask_up = min((float(a.price) for a in book_up.asks), default=None)
        best_ask_down = min((float(a.price) for a in book_down.asks), default=None)

        print(f"Best Ask UP   : {best_ask_up}")
        print(f"Best Ask DOWN : {best_ask_down}\n")

        # Fair value simple (on prendra le mid plus tard, ici on simule)
        # Pour l'exemple on suppose que le modèle dit 0.55 pour UP
        fair_up = 0.55
        fair_down = 1 - fair_up

        print(f"Fair Value UP   (simulée) : {fair_up}")
        print(f"Fair Value DOWN (simulée) : {fair_down}\n")

        # Edge exécutable
        edge_up = calculate_executable_edge(fair_up, best_ask_up) if best_ask_up else None
        edge_down = calculate_executable_edge(fair_down, best_ask_down) if best_ask_down else None

        print(f"Edge UP   : {edge_up:.4f}" if edge_up is not None else "Edge UP   : N/A")
        print(f"Edge DOWN : {edge_down:.4f}" if edge_down is not None else "Edge DOWN : N/A")

        if edge_up and edge_up > 0.02:
            print("\n→ PAPER BUY UP (edge > 2%)")
        if edge_down and edge_down > 0.02:
            print("\n→ PAPER BUY DOWN (edge > 2%)")

if __name__ == "__main__":
    asyncio.run(main())