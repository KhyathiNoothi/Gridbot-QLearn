"""Start Gridbot:   python main.py

Written with an async loop so the same file also runs in a browser via pygbag
(`pip install pygbag`, then `pygbag .` in this folder).
"""
import asyncio

from gridbot.game import App


async def main():
    app = App()
    while app.running:
        app.frame()
        await asyncio.sleep(0)


if __name__ == "__main__":
    asyncio.run(main())
