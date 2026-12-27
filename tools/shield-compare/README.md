Compare simulated Shield matches with real ones (Cricsheet ball-by-ball, https://cricsheet.org/downloads/ssh_json.zip).

  node tools/shield-compare/sim-shield.ts <seed> <matches> > sim.jsonl        # one JSON line per simulated match
  python3 cricsheet-extract.py <unzipped dir> 2022/23,2023/24 > raw.jsonl      # same shape from real matches
  python3 cricsheet-spinners.py raw.jsonl > real.jsonl                         # pace/spin split by a hand list of spinners
  node report.mjs real.jsonl ; node report.mjs sim.jsonl                       # the same summary for both
