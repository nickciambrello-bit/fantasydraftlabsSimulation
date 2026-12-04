# Which last-season signals beat the ADP price? (2020-2025, Sleeper half-PPR ADP 1-180)

850 player-seasons. Residual = real half-PPR season points minus the ADP price (what players at that positional ADP rank scored in other seasons). Gap = average residual of the top third of the signal minus the bottom third, inside the same position and draft range. 'Holds' = same direction in 5+ of 6 seasons.

## QB

| Signal | Range | n | Gap (pts) | 2020 | 2021 | 2022 | 2023 | 2024 | 2025 | Holds |
|---|---|---|---|---|---|---|---|---|---|---|
| rush_ppg | early | 71 | +1.3 | +3 | -2 | +4 | +0 | -1 | -0 |  3/6 |
| rush_ppg | all | 100 | +0.6 | +3 | -0 | +3 | -0 | -1 | +1 |  3/6 |
| pass_td_rate | early | 69 | -1.3 | -2 | -0 | -5 | -1 |  | -3 | yes 5/6 |
| pass_td_rate | all | 98 | -1.2 | -1 | +1 | -4 | +0 | +0 | -3 |  3/6 |
| pts_per_dropback | early | 69 | +0.5 |  | -2 | +4 | +0 | +4 | -1 |  3/6 |
| pts_per_dropback | all | 98 | -0.1 | +3 | -0 | -0 | -1 | +1 | -3 |  4/6 |
| pass_att_pg | early | 69 | -0.6 | -3 | +3 | -1 | -2 | -2 | -1 | yes 5/6 |
| pass_att_pg | all | 98 | -0.9 | -4 | +2 | -2 | -2 | -1 | -1 | yes 5/6 |
| pass_adot | early | 69 | +1.0 | +0 | -2 | +0 | +2 | -1 | +1 |  4/6 |
| pass_adot | all | 98 | +0.7 | +1 |  | -0 | +1 | +0 | +0 |  4/6 |
| ppg_prev | early | 71 | -0.4 |  | -2 |  | -1 | +4 | -3 |  3/6 |
| ppg_prev | all | 100 | -0.9 | +0 | +0 | -1 | -2 | +1 | -3 |  3/6 |
| career_year | early | 72 | -1.0 | -3 | -1 | -4 | +1 |  | +0 |  3/6 |
| career_year | middle | 38 | +0.3 | +2 | +3 | -3 |  |  |  |  2/6 |
| career_year | all | 110 | -0.3 | -0 | +1 | -5 | +2 | +1 | -1 |  3/6 |
| prev_adp_rank | early | 72 | +0.6 |  | +2 |  |  | -5 | -1 |  1/6 |
| prev_adp_rank | middle | 38 | -0.6 |  | -4 |  |  | +2 |  |  1/6 |
| prev_adp_rank | all | 110 | +1.7 |  | -1 |  | -2 | +0 | +2 |  2/6 |
| team_env | early | 72 | -0.3 | +1 | +2 | +2 | -3 | -3 | -0 |  3/6 |
| team_env | middle | 38 | +0.4 |  |  |  |  | -6 | -1 |  0/6 |
| team_env | all | 110 | -0.4 | +1 | +5 | -0 | -1 | -3 | -1 |  4/6 |
| pass_game_share | early | 72 | -0.9 | +1 | -2 | +3 | +1 |  | -1 |  2/6 |
| pass_game_share | middle | 38 | -2.2 | +0 | -3 |  |  |  | -2 |  2/6 |
| pass_game_share | all | 110 | -1.6 | -0 | -1 | +1 | -1 | -3 | -2 | yes 5/6 |
| catchers_score | early | 72 | -0.4 | +2 | +1 | +3 | -2 | -1 |  |  2/6 |
| catchers_score | middle | 38 | -0.1 | -1 |  |  |  | -4 | -2 |  3/6 |
| catchers_score | all | 110 | -0.4 | +1 | +4 | +1 | +2 | -2 | -1 |  2/6 |

## RB

| Signal | Range | n | Gap (pts) | 2020 | 2021 | 2022 | 2023 | 2024 | 2025 | Holds |
|---|---|---|---|---|---|---|---|---|---|---|
| rec_ppg | early | 100 | -0.0 | -1 | +1 | -1 | +2 | -3 | +1 |  3/6 |
| rec_ppg | middle | 115 | +0.5 | -0 | -1 | -1 | +1 | +0 | +4 |  3/6 |
| rec_ppg | all | 237 | -0.0 | +1 | -0 | -2 | -0 | -0 | +2 |  4/6 |
| yds_per_team_att | early | 99 | -0.1 | +1 | +1 | +1 | +1 | -4 | -0 |  2/6 |
| yds_per_team_att | middle | 113 | +0.8 | +2 | -1 | +0 | +1 | -0 | +5 |  4/6 |
| yds_per_team_att | all | 234 | -0.5 | +1 | -1 | -3 | -1 | -1 | +1 |  4/6 |
| tgt_per_team_att | early | 99 | -0.4 | +0 | -1 | -0 | +2 | -0 | -2 |  4/6 |
| tgt_per_team_att | middle | 113 | +0.7 | +0 | -0 | -1 | +1 | -1 | +6 |  3/6 |
| tgt_per_team_att | all | 234 | -0.1 | +0 | -1 | -1 | -0 | -0 | +3 |  4/6 |
| run10_rate | early | 100 | +0.5 | +0 | +2 | -1 | +1 | +2 | -1 |  4/6 |
| run10_rate | middle | 106 | +0.6 | +3 | +2 | +1 | +2 | -2 | +0 | yes 5/6 |
| run10_rate | all | 224 | +0.4 | +1 | +1 | +0 | -1 | +0 | -0 |  4/6 |
| td_pg | early | 100 | +0.7 | +2 | +1 | +1 | -1 | -1 | +2 |  4/6 |
| td_pg | middle | 115 | -0.4 | -0 | -0 | +1 | -2 | -1 | -0 | yes 5/6 |
| td_pg | all | 237 | -0.4 | +2 | -0 | -1 | -4 | +1 | -0 |  4/6 |
| ppg_prev | early | 100 | +1.0 | +5 | +2 | -1 | +1 | -1 | -0 |  3/6 |
| ppg_prev | middle | 115 | +0.2 | +0 | -0 | +2 | -1 | -0 | +0 |  3/6 |
| ppg_prev | all | 237 | +0.2 | +2 | +1 | -1 | -2 | +1 | +1 |  4/6 |
| career_year | early | 108 | +1.0 | -4 | +1 | +3 | +1 | +2 | +2 | yes 5/6 |
| career_year | middle | 144 | -0.2 | -1 | +1 | -3 | -2 | -0 | +3 |  4/6 |
| career_year | all | 285 | +0.2 | -1 | -1 | +0 | -1 | +1 | +3 |  3/6 |
| prev_adp_rank | early | 108 | -0.4 |  | -1 | +0 | +0 |  | -2 |  2/6 |
| prev_adp_rank | middle | 144 | -0.5 |  | +1 | +2 | -1 | -2 | -3 |  3/6 |
| prev_adp_rank | all | 285 | -0.6 |  | -1 | +1 | +0 | -3 | -2 |  3/6 |
| team_env | early | 108 | +0.6 | +0 | -3 | -1 | +3 | +1 | +2 |  4/6 |
| team_env | middle | 144 | -0.1 | -1 | +3 | -1 | -2 | -1 | +1 |  4/6 |
| team_env | all | 285 | +0.0 | -1 | -0 | -0 | +0 | +0 | +0 |  3/6 |
| pass_game_share | early | 108 | +0.7 | -2 | +1 | +0 | -1 | -0 | +1 |  3/6 |
| pass_game_share | middle | 144 | +1.2 | +0 | +2 | +0 | +2 | +1 | +1 | yes 6/6 |
| pass_game_share | all | 285 | +0.7 | +0 | +1 | +0 | +1 | +2 | +0 | yes 6/6 |
| teammate_rb | early | 108 | +0.3 | +0 | -0 | -2 | +3 | -1 |  |  2/6 |
| teammate_rb | middle | 144 | -1.9 | -2 | +0 | -2 | -6 | -0 | -1 | yes 5/6 |
| teammate_rb | all | 285 | -0.2 | -0 | +0 | -1 | +1 | -1 | -0 |  4/6 |

## WR

| Signal | Range | n | Gap (pts) | 2020 | 2021 | 2022 | 2023 | 2024 | 2025 | Holds |
|---|---|---|---|---|---|---|---|---|---|---|
| ppg_prev | early | 106 | +0.2 | -1 | -3 | +3 | -0 | +2 | +1 |  3/6 |
| ppg_prev | middle | 119 | +0.0 | +1 | -0 | -1 | +3 | -2 | -1 |  2/6 |
| ppg_prev | late | 69 | +0.7 |  | +2 | +1 | +1 | +0 | +1 | yes 5/6 |
| ppg_prev | all | 294 | +0.2 | +2 | -2 | +1 | +1 | -0 | +1 |  4/6 |
| yds_per_team_att | early | 106 | +0.3 | +4 | -2 | +1 | -1 | +1 | +1 |  4/6 |
| yds_per_team_att | middle | 118 | +0.2 | +1 | -1 | +0 | +2 | -3 | +1 |  4/6 |
| yds_per_team_att | late | 69 | +0.4 |  | +2 | +0 | -0 | +3 |  |  3/6 |
| yds_per_team_att | all | 293 | +0.2 | +2 | -2 | +2 | +1 | -1 | +1 |  4/6 |
| fd_per_team_att | early | 106 | +0.2 | +3 | -4 | +4 | +1 | +0 | +2 | yes 5/6 |
| fd_per_team_att | middle | 118 | +0.8 |  | -1 | +1 | +2 | -2 | +3 |  3/6 |
| fd_per_team_att | late | 69 | +1.2 |  | +3 | +0 | +1 | +3 | +0 | yes 5/6 |
| fd_per_team_att | all | 293 | +0.3 | +2 | -1 | +1 | +1 | -1 | +1 |  4/6 |
| tgt_share | early | 106 | +0.4 | +3 | -2 | +3 | +1 | +0 | +3 | yes 5/6 |
| tgt_share | middle | 118 | -0.2 | +2 | -1 | -1 | +2 | -3 | +0 |  3/6 |
| tgt_share | late | 69 | +1.4 |  | +3 | +0 | +2 | +3 | +1 | yes 5/6 |
| tgt_share | all | 293 | -0.0 | +0 | -1 | +0 | +1 | -1 | +1 |  2/6 |
| adot | early | 106 | -1.0 | -2 | -1 | -0 | -2 | -1 | -3 | yes 6/6 |
| adot | middle | 115 | +0.1 | -1 | -2 | +2 | -1 | -1 | +3 |  2/6 |
| adot | late | 64 | -0.3 | +4 | -2 |  | +0 | +1 | -2 |  2/6 |
| adot | all | 285 | -0.4 | +0 | -1 | +0 | -0 | -1 | -1 |  4/6 |
| yac_per_rec | early | 106 | +0.5 | +1 | +3 | +0 | -1 | -0 | +1 |  4/6 |
| yac_per_rec | middle | 116 | -0.4 | -1 | +1 | -2 | -1 | +1 | -1 |  4/6 |
| yac_per_rec | late | 64 | -1.6 |  | -4 | -1 | -6 | +0 | +1 |  3/6 |
| yac_per_rec | all | 286 | -0.3 | -0 | +1 | -1 | -2 | +0 | +0 |  3/6 |
| td_pg | early | 106 | -0.8 | -1 | +0 | +1 | -3 | +0 | -4 |  3/6 |
| td_pg | middle | 119 | -0.1 | +0 | -1 | +1 | +1 | -0 | -1 |  3/6 |
| td_pg | late | 69 | +0.2 |  | +1 |  | +1 | -2 | +2 |  3/6 |
| td_pg | all | 294 | -0.1 | +2 | -1 | +1 | +0 | -0 | -1 |  3/6 |
| career_year | early | 108 | -0.1 | -1 | -1 | +1 | +1 | +1 | -1 |  3/6 |
| career_year | middle | 144 | +0.1 | +1 | -1 | -1 | +1 | -1 | +2 |  3/6 |
| career_year | late | 98 | +0.3 | +1 | +1 | -0 | +1 | +2 | -1 |  4/6 |
| career_year | all | 350 | +0.2 | +1 | -1 | -0 | +2 | -0 | +1 |  3/6 |
| prev_adp_rank | early | 108 | +0.2 |  | +2 | -2 | -2 | +0 | +1 |  3/6 |
| prev_adp_rank | middle | 144 | -0.9 |  | -0 | -1 | -1 | +0 | -1 |  4/6 |
| prev_adp_rank | late | 98 | -0.5 |  |  | +0 | -0 | -1 | -0 |  3/6 |
| prev_adp_rank | all | 350 | -0.3 |  | +1 | -0 | -2 | +0 | -0 |  3/6 |
| team_env | early | 108 | +1.0 | -0 | +5 | +4 | +1 | -0 | -2 |  3/6 |
| team_env | middle | 144 | -0.4 | +1 | +0 | -0 | -0 | -1 | -0 |  4/6 |
| team_env | late | 98 | -1.8 |  | -3 | -0 | -2 | -3 | -2 | yes 5/6 |
| team_env | all | 350 | -0.2 | +0 | +0 | +1 | +0 | -2 | -1 |  2/6 |
| pass_game_share | early | 108 | -0.9 | -2 | -2 | +1 | -1 | +1 | -3 |  4/6 |
| pass_game_share | middle | 144 | +0.1 | -1 | +2 | -0 | +0 | -2 | +1 |  3/6 |
| pass_game_share | late | 98 | -0.5 |  | -1 | -1 | -1 | -1 | +0 |  4/6 |
| pass_game_share | all | 350 | -0.4 | -1 | +1 | +0 | -0 | -1 | -1 |  4/6 |
| catchers_score | early | 108 | +0.9 | -1 | +4 | +3 | -0 | +0 | -2 |  3/6 |
| catchers_score | middle | 144 | +0.1 | -1 | +2 | +0 | -0 | -2 | +1 |  3/6 |
| catchers_score | late | 98 | -1.6 |  | -4 | -1 | -1 | +0 |  |  3/6 |
| catchers_score | all | 350 | -0.3 | -1 | +1 | +0 | -1 | -0 | -1 |  4/6 |
| teammate_wr_rank | early | 108 | -0.9 | +1 | +3 | -1 |  |  |  |  1/6 |
| teammate_wr_rank | middle | 144 | +1.1 | +0 | +1 | +1 | +1 |  |  |  4/6 |
| teammate_wr_rank | late | 98 | -1.1 | +1 |  | +1 | -2 | +0 |  |  1/6 |
| teammate_wr_rank | all | 350 | -0.3 | +0 | -1 | +1 | -1 |  |  |  2/6 |

## TE

| Signal | Range | n | Gap (pts) | 2020 | 2021 | 2022 | 2023 | 2024 | 2025 | Holds |
|---|---|---|---|---|---|---|---|---|---|---|
| ppg_prev | middle | 60 | -1.0 | -1 | -2 | -0 | +1 | +0 | -3 |  4/6 |
| ppg_prev | all | 96 | +1.0 | +0 | +1 | +2 | +1 | +2 | +1 | yes 6/6 |
| yds_per_team_att | middle | 60 | -0.6 | -2 | -2 | +2 | +2 | -3 |  |  3/6 |
| yds_per_team_att | all | 96 | +0.7 | +1 | +2 | +1 | +1 | +0 | +1 | yes 6/6 |
| tgt_per_team_att | middle | 60 | -0.8 |  | -1 | +0 | +1 |  | -2 |  2/6 |
| tgt_per_team_att | all | 96 | +0.6 | +1 | +2 | +2 | +2 | -2 | -1 |  4/6 |
| fd_per_team_att | middle | 60 | -1.2 |  | -3 | +2 | +1 | -4 | -2 |  3/6 |
| fd_per_team_att | all | 96 | +0.1 | +1 | +0 | +0 | +0 | -1 | -1 |  4/6 |
| adot | middle | 60 | -0.2 | -1 |  | -1 |  |  | +0 |  2/6 |
| adot | all | 96 | -0.2 | -0 |  | -1 | -2 | +1 | -1 |  4/6 |
| td_pg | middle | 60 | +0.4 | -1 | -1 | +0 |  | +2 | +0 |  3/6 |
| td_pg | all | 96 | +0.7 | +0 | +1 | +2 | +1 | +1 | -1 | yes 5/6 |
| career_year | early | 36 | +1.6 | +1 |  |  |  | +3 | -1 |  2/6 |
| career_year | middle | 68 | -0.3 | -1 | +2 | +0 | +1 | -0 | -3 |  3/6 |
| career_year | all | 105 | +0.1 | -0 | +1 | +3 | +1 | +1 | -2 |  4/6 |
| prev_adp_rank | early | 36 | -0.9 |  | -3 |  |  | +1 |  |  1/6 |
| prev_adp_rank | middle | 68 | +0.1 |  | -1 | -1 | +2 |  | +1 |  2/6 |
| prev_adp_rank | all | 105 | -0.2 |  | -3 | -1 | +1 |  | -0 |  3/6 |
| team_env | early | 36 | +0.6 |  |  | +2 |  |  | -3 |  1/6 |
| team_env | middle | 68 | +0.4 | +1 | +2 | +0 | +2 | -4 | +1 | yes 5/6 |
| team_env | all | 105 | +0.4 | +1 | +1 | +1 | +2 | -4 | +0 | yes 5/6 |
| pass_game_share | early | 36 | +2.5 | +3 | +3 |  | +2 | +2 | +1 | yes 5/6 |
| pass_game_share | middle | 68 | +0.0 | -1 | +2 | -0 | +2 | -2 | +1 |  3/6 |
| pass_game_share | all | 105 | +0.9 | +1 | +3 | +2 | +1 | -1 | +1 | yes 5/6 |
| catchers_score | early | 36 | +1.6 |  |  | +4 | +3 |  |  |  2/6 |
| catchers_score | middle | 68 | +0.3 | +0 | +4 | +0 | +1 | -2 | +2 | yes 5/6 |
| catchers_score | all | 105 | +0.5 | +3 | +1 | +1 | +2 | -2 | -1 |  4/6 |

## All signals together (each season fitted on the other five)

'+ signals' = ridge on every signal. '+ rules' = only signals whose top-vs-bottom-third gap pointed the same way in 4+ of the 5 training seasons, each worth half its average gap. Both are refit for every held-out season.

| Position | Price: miss | + signals: miss | Rank corr price | Rank corr + signals | Seasons better | + rules: miss | Rank corr + rules | Seasons better |
|---|---|---|---|---|---|---|---|---|
| QB | 2.5 | 2.6 | 0.505 | 0.465 | 1/6 | 2.6 | 0.506 | 4/6 |
| RB | 2.7 | 2.8 | 0.665 | 0.661 | 2/6 | 2.7 | 0.669 | 3/6 |
| WR | 2.3 | 2.3 | 0.663 | 0.665 | 3/6 | 2.3 | 0.660 | 3/6 |
| TE | 1.8 | 1.9 | 0.453 | 0.413 | 1/6 | 1.8 | 0.415 | 0/6 |
| ALL | 2.4 | 2.5 | 0.572 | 0.551 | 1/6 | 2.4 | 0.563 | 3/6 |

Biggest weights (fitted on all seasons, standardized, points per 1 SD):

- QB: prev_adp_rank +0.1, pass_td_rate_x_early -0.1, prev_adp_rank_x_early +0.1, rush_ppg +0.1, pass_adot +0.1, pass_td_rate -0.1, pass_game_share -0.1, pass_att_pg -0.1
- RB: run10_rate +0.1, teammate_rb -0.1, prev_adp_rank -0.1, tgt_per_team_att_x_early -0.1, pass_game_share +0.1, td_pg -0.1, yds_per_team_att +0.1, early -0.1
- WR: yac_per_rec_miss -0.1, adot -0.1, catchers_score_x_early +0.1, team_env_x_early +0.1, prev_adp_rank_x_early +0.1, fd_per_team_att +0.1, adot_miss -0.1, teammate_wr_rank +0.1
- TE: yds_per_team_att +0.1, pass_game_share +0.1, late -0.1, yds_per_team_att_x_early +0.1, catchers_score +0.1, ppg_prev +0.0, fd_per_team_att_x_early +0.0, adot -0.0
