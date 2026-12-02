# CTT Squawk: setup

Plays Benzinga Pro's Equity Squawk inside the CTT chart. You never have to look at the Benzinga page.

## What you need

- A computer with Google Chrome. It does not work on a phone or iPad.
- Your own Benzinga Pro account that includes Equity Squawk.
- Access to the CTT chart. Right now only CTT admins have it.
- The `ctt-squawk` folder (unzip `ctt-squawk.zip`).

## Install it (once)

1. Unzip the file. Put the `ctt-squawk` folder somewhere it can stay, like Documents. Chrome runs the add-on from that folder, so don't move or delete it later.
2. In Chrome, go to `chrome://extensions`.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** (top left) and pick the `ctt-squawk` folder.
5. Check that a card named **CTT Squawk** appears and is switched on.
6. Go to `https://pro.benzinga.com` in Chrome and sign in. Then close that tab.
7. Open the CTT chart, or reload it if it's already open.

## Use it

1. Click **Squawk** in the bar at the bottom of the chart. The first start can take about 20 seconds.
2. Use the speaker button to mute and the slider for volume.
3. Click **Squawk** again to stop.

Next to the slider you'll see one of these:

- **Talking**: someone is speaking right now.
- **Quiet · last heard 1:42 PM**: it's on, and nobody is speaking.
- **Connected · nobody talking yet**: it's on, and you haven't heard anything so far.

Squawk can be silent for several minutes between headlines. Equity Squawk runs 6 AM to 6 PM Eastern on market days.

## If something goes wrong

| What you see | What to do |
|---|---|
| No **Squawk** button | Check that CTT Squawk is on at `chrome://extensions`, then reload the chart. |
| **Sign in to Benzinga** | Click it, sign in, go back to the chart, and click **Squawk** again. |
| **Reload the Benzinga tab** | Reload that tab, then click **Squawk** again. |
| **Update squawk** | There's a newer version. Get the new zip, replace the files in your `ctt-squawk` folder, then click it. |
| It stops on its own | The same Benzinga account may be playing squawk somewhere else. Close the other one. |
| Still stuck | Click the round arrow on the CTT Squawk card at `chrome://extensions`, then reload the chart. |

## How it works, and what it can see

- The add-on opens Benzinga Pro in a hidden window, using your own sign-in, and presses Play on Equity Squawk.
- The sound goes straight from that window to your chart, inside your own computer.
- It can press Play and Stop. It does not read your password, cookies or account details.
- Clicking Squawk to stop closes the hidden window. If you close the chart, it closes by itself about 2 minutes later.
