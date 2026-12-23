"""Which country an IP is registered in, looked up offline so no attacker IP ever leaves the laptop.
Data: geo-whois-asn-country (public domain) and Natural Earth (public domain). Points are country centers."""
import bisect, gzip, ipaddress, json, os, struct

HERE = os.path.dirname(os.path.abspath(__file__))
with gzip.open(os.path.join(HERE, "ip.bin")) as f:
    data = f.read()
N = len(data) // 5
STARTS, CODES = struct.unpack(f">{N}I", data[:N * 4]), data[N * 4:]
with open(os.path.join(HERE, "countries.json")) as f:
    COUNTRIES = json.load(f)


def locate(ip):
    """[country, latitude, longitude], or None when it isn't known."""
    try:
        at = int(ipaddress.IPv4Address(ip))
    except ValueError:
        return None
    found = COUNTRIES[CODES[bisect.bisect_right(STARTS, at) - 1]]
    return found if found and found[1] is not None else None
