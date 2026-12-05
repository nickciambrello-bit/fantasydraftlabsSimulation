# Draft replay with ESPN's preseason projections (own = ESPN)

```
8404 team-seasons from real drafts
adp                      vs ADP   +0.0  CI naive [+0.0,+0.0]  CI season [+0.0,+0.0]  beats ADP 0.00  rank% 0.69  {'2022': 0.0, '2023': 0.0, '2024': 0.0, '2025': 0.0}
market:need              vs ADP  +27.5  CI naive [+24.4,+30.7]  CI season [+4.4,+52.5]  beats ADP 0.57  rank% 0.73  {'2022': 8.0, '2023': 29.8, '2024': 31.6, '2025': 44.4}
own:need                 vs ADP  +26.9  CI naive [+22.8,+31.1]  CI season [-140.3,+204.3]  beats ADP 0.55  rank% 0.74  {'2022': -37.9, '2024': 33.0, '2025': 100.9}
ownrank25:need           vs ADP  +22.0  CI naive [+18.2,+25.7]  CI season [-19.6,+65.6]  beats ADP 0.56  rank% 0.73  {'2022': 3.5, '2024': 30.1, '2025': 35.5}
ownrank100:need          vs ADP   +5.9  CI naive [+1.7,+10.1]  CI season [-131.2,+140.3]  beats ADP 0.51  rank% 0.70  {'2022': -26.1, '2024': 67.7, '2025': -27.9}
real                     vs ADP -135.9  CI naive [-140.9,-130.9]  CI season [-184.1,-86.8]  beats ADP 0.24  rank% 0.50  {'2022': -176.2, '2023': -116.8, '2024': -107.7, '2025': -141.2}

8404 team-seasons from real drafts
adp                      vs ADP   +0.0  CI naive [+0.0,+0.0]  CI season [+0.0,+0.0]  beats ADP 0.00  rank% 0.69  {'2022': 0.0, '2023': 0.0, '2024': 0.0, '2025': 0.0}
market:need              vs ADP  +27.5  CI naive [+24.4,+30.7]  CI season [+4.4,+52.5]  beats ADP 0.57  rank% 0.73  {'2022': 8.0, '2023': 29.8, '2024': 31.6, '2025': 44.4}
ownblend25:need          vs ADP  +18.7  CI naive [+15.1,+22.4]  CI season [-48.4,+89.5]  beats ADP 0.54  rank% 0.73  {'2022': -10.2, '2024': 28.2, '2025': 43.7}
ownblend50:need          vs ADP  +16.7  CI naive [+12.8,+20.5]  CI season [-83.9,+123.5]  beats ADP 0.54  rank% 0.72  {'2022': -19.6, '2024': 15.4, '2025': 63.6}
ownblend75:need          vs ADP   +2.2  CI naive [-1.8,+6.2]  CI season [-138.2,+151.5]  beats ADP 0.49  rank% 0.70  {'2022': -44.2, '2024': -6.1, '2025': 70.3}
real                     vs ADP -135.9  CI naive [-140.9,-130.9]  CI season [-184.1,-86.8]  beats ADP 0.24  rank% 0.50  {'2022': -176.2, '2023': -116.8, '2024': -107.7, '2025': -141.2}
```

# Same replay with our model's projections (own = ours), for reference

```
8404 team-seasons from real drafts
adp                      vs ADP   +0.0  CI naive [+0.0,+0.0]  CI season [+0.0,+0.0]  beats ADP 0.00  rank% 0.69  {'2022': 0.0, '2023': 0.0, '2024': 0.0, '2025': 0.0}
market:need              vs ADP  +27.5  CI naive [+24.4,+30.7]  CI season [+4.4,+52.5]  beats ADP 0.57  rank% 0.73  {'2022': 8.0, '2023': 29.8, '2024': 31.6, '2025': 44.4}
own:need                 vs ADP  -87.8  CI naive [-91.9,-83.8]  CI season [-217.4,+32.4]  beats ADP 0.32  rank% 0.55  {'2022': 2.7, '2023': -151.4, '2024': -59.1, '2025': -162.3}
ownrank25:need           vs ADP  +31.6  CI naive [+28.3,+34.9]  CI season [-11.8,+72.8]  beats ADP 0.58  rank% 0.74  {'2022': 25.8, '2023': 23.2, '2024': 67.9, '2025': 5.1}
ownrank100:need          vs ADP -113.2  CI naive [-117.7,-108.7]  CI season [-332.4,+90.0]  beats ADP 0.30  rank% 0.51  {'2022': -42.9, '2023': -187.5, '2024': 18.3, '2025': -272.7}
real                     vs ADP -135.9  CI naive [-140.9,-130.9]  CI season [-184.1,-86.8]  beats ADP 0.24  rank% 0.50  {'2022': -176.2, '2023': -116.8, '2024': -107.7, '2025': -141.2}
```
