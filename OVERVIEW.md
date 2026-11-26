# Tailscale Connect

Reach Paseo from your phone over Tailscale, without depending on the Paseo relay. The plugin adds a Tailscale screen where you can turn phone access on or off, copy the address to enter on your phone, see the devices on your Tailscale network, and check how the relay is performing from your computer.

## How it works

When your daemon listens only on its own machine, which is the default, turning on phone access runs `tailscale serve` to forward the daemon's port to your Tailscale network. The daemon's settings do not change and it does not restart. Turning access off removes only that port, and other Tailscale Serve entries are left alone. If another service already uses the port, the plugin leaves it untouched and tells you.

## Setup

Tailscale must be installed and signed in on the daemon machine and on your phone, using the same Tailscale network. On Linux, the daemon's user needs permission to manage Tailscale, which you can grant with `sudo tailscale set --operator=$USER`.

After turning access on, add the connection once in the Paseo app under **Settings → Add host → Direct connection**, using the host and port shown by the plugin. Plugins cannot add this connection for you.

## Security

Devices on your Tailscale network can reach the daemon unless your Tailscale access rules block them. A device that connects can control Paseo and its agents, so restrict access with Tailscale rules or set a Paseo password if you share your network with other people or computers. Access is not exposed to the public internet.

The relay check makes HTTPS requests from the daemon machine to `relay.paseo.sh` and `paseo.sh` only when you press the button. The plugin reads the daemon's listen address and whether a password is set, and it never reads out or sends the password itself.
