# Hand-check: report numbers vs the sources (2026 week 16)

Made by `research/weekly-report/handcheck.py`: what the report saved for week 17 (built from games through week 16) compared with the raw source files and with Sleeper, a separate provider.

**Result: 49 of 51 match.** The 2 differences are explained, not bugs:

- **Samaje Perine red-zone carries, 9 vs 8:** one carry started exactly at the opponent 20. We count the 20 as inside the red zone (the usual definition, and the one our projections already use); Sleeper does not.
- **Josh Allen yards after contact, 17 vs 25:** we use Pro Football Reference (17, which our number matches exactly). Sleeper says 25. The two providers disagree for this player; they agreed for 126 of 130 runners in the step 1 check.

| check                                     | player/team           |   ours |   source | source_name                                | match   |
|:------------------------------------------|:----------------------|-------:|---------:|:-------------------------------------------|:--------|
| target share (last game)                  | Samaje Perine         |  0.182 |    0.182 | nflverse target_share                      | True    |
| snap share (last game)                    | Samaje Perine         |  0.72  |    0.72  | Sleeper off_snp / tm_off_snp               | True    |
| half-PPR points (last game)               | Samaje Perine         | 30.1   |   30.1   | Sleeper pts_half_ppr                       | True    |
| red-zone targets (last game)              | Samaje Perine         |  1     |    1     | Sleeper rec_rz_tgt                         | True    |
| red-zone carries (last game)              | Samaje Perine         |  9     |    8     | Sleeper rush_rz_att                        | False   |
| expected PPR points (last game)           | Samaje Perine         | 26.38  |   26.41  | ffopportunity total_fantasy_points_exp     | True    |
| yards after contact (last game)           | Samaje Perine         | 32     |   32     | Pro Football Reference (nflverse advstats) | True    |
| yards after contact per carry (last game) | Samaje Perine         |  1.6   |    1.6   | Sleeper rush_yac / rush_att                | True    |
| target share (last game)                  | George Pickens        |  0.375 |    0.375 | nflverse target_share                      | True    |
| snap share (last game)                    | George Pickens        |  0.87  |    0.87  | Sleeper off_snp / tm_off_snp               | True    |
| half-PPR points (last game)               | George Pickens        | 26.3   |   26.3   | Sleeper pts_half_ppr                       | True    |
| red-zone targets (last game)              | George Pickens        |  3     |    3     | Sleeper rec_rz_tgt                         | True    |
| red-zone carries (last game)              | George Pickens        |  0     |    0     | Sleeper rush_rz_att                        | True    |
| expected PPR points (last game)           | George Pickens        | 31.64  |   31.64  | ffopportunity total_fantasy_points_exp     | True    |
| target share (last game)                  | Jaxon Smith-Njigba    |  0.478 |    0.478 | nflverse target_share                      | True    |
| snap share (last game)                    | Jaxon Smith-Njigba    |  0.77  |    0.77  | Sleeper off_snp / tm_off_snp               | True    |
| half-PPR points (last game)               | Jaxon Smith-Njigba    | 22.7   |   22.7   | Sleeper pts_half_ppr                       | True    |
| red-zone targets (last game)              | Jaxon Smith-Njigba    |  0     |    0     | Sleeper rec_rz_tgt                         | True    |
| red-zone carries (last game)              | Jaxon Smith-Njigba    |  0     |    0     | Sleeper rush_rz_att                        | True    |
| expected PPR points (last game)           | Jaxon Smith-Njigba    | 18.14  |   18.11  | ffopportunity total_fantasy_points_exp     | True    |
| yards after contact (last game)           | Jaxon Smith-Njigba    |  0     |    0     | Pro Football Reference (nflverse advstats) | True    |
| yards after contact per carry (last game) | Jaxon Smith-Njigba    |  0     |    0     | Sleeper rush_yac / rush_att                | True    |
| target share (last game)                  | Pat Bryant            |  0.256 |    0.256 | nflverse target_share                      | True    |
| snap share (last game)                    | Pat Bryant            |  0.73  |    0.73  | Sleeper off_snp / tm_off_snp               | True    |
| half-PPR points (last game)               | Pat Bryant            | 22.1   |   22.1   | Sleeper pts_half_ppr                       | True    |
| red-zone targets (last game)              | Pat Bryant            |  2     |    2     | Sleeper rec_rz_tgt                         | True    |
| red-zone carries (last game)              | Pat Bryant            |  0     |    0     | Sleeper rush_rz_att                        | True    |
| expected PPR points (last game)           | Pat Bryant            | 22.42  |   22.43  | ffopportunity total_fantasy_points_exp     | True    |
| target share (last game)                  | Josh Allen            |  0     |    0     | nflverse target_share                      | True    |
| snap share (last game)                    | Josh Allen            |  1     |    1     | Sleeper off_snp / tm_off_snp               | True    |
| half-PPR points (last game)               | Josh Allen            | 26.14  |   26.14  | Sleeper pts_half_ppr                       | True    |
| red-zone targets (last game)              | Josh Allen            |  0     |    0     | Sleeper rec_rz_tgt                         | True    |
| red-zone carries (last game)              | Josh Allen            |  0     |    0     | Sleeper rush_rz_att                        | True    |
| expected PPR points (last game)           | Josh Allen            | 23.68  |   23.7   | ffopportunity total_fantasy_points_exp     | True    |
| yards after contact (last game)           | Josh Allen            | 17     |   17     | Pro Football Reference (nflverse advstats) | True    |
| yards after contact per carry (last game) | Josh Allen            |  4.25  |    6.25  | Sleeper rush_yac / rush_att                | False   |
| target share (last game)                  | Caleb Douglas         |  0.433 |    0.433 | nflverse target_share                      | True    |
| snap share (last game)                    | Caleb Douglas         |  0.83  |    0.83  | Sleeper off_snp / tm_off_snp               | True    |
| half-PPR points (last game)               | Caleb Douglas         | 22     |   22     | Sleeper pts_half_ppr                       | True    |
| red-zone targets (last game)              | Caleb Douglas         |  0     |    0     | Sleeper rec_rz_tgt                         | True    |
| red-zone carries (last game)              | Caleb Douglas         |  0     |    0     | Sleeper rush_rz_att                        | True    |
| expected PPR points (last game)           | Caleb Douglas         | 20.38  |   20.39  | ffopportunity total_fantasy_points_exp     | True    |
| PPR points allowed to WR (week 16)        | CIN                   | 22.6   |   22.6   | Sleeper CIN fan_pts_allow_wr               | True    |
| PPR points allowed to TE (week 16)        | CIN                   | 21.3   |   21.3   | Sleeper CIN fan_pts_allow_te               | True    |
| PPR points allowed to WR (week 16)        | DET                   | 16.3   |   16.3   | Sleeper DET fan_pts_allow_wr               | True    |
| PPR points allowed to TE (week 16)        | DET                   | 22.6   |   22.6   | Sleeper DET fan_pts_allow_te               | True    |
| PPR points allowed to WR (week 16)        | KC                    | 27.6   |   27.6   | Sleeper KC fan_pts_allow_wr                | True    |
| PPR points allowed to TE (week 16)        | KC                    |  4.7   |    4.7   | Sleeper KC fan_pts_allow_te                | True    |
| home implied points                       | CIN (2026_17_BAL_CIN) | 31.5   |   31.5   | games.csv (total + spread) / 2             | True    |
| home implied points                       | JAX (2026_17_WAS_JAX) | 25     |   25     | games.csv (total + spread) / 2             | True    |
| home implied points                       | LAC (2026_17_KC_LAC)  | 18.2   |   18.2   | games.csv (total + spread) / 2             | True    |

49 of 51 match
