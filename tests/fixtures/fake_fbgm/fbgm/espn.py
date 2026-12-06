FRESH = False
def _get(url, headers=None, ttl=None):
    raise RuntimeError("network not allowed in tests")


def pro_schedule():  # FAKE_MODE=panel only: today (scoring period 48) HOU hosts PHX, MIL visits UTAH
    return [{"id": 10, "proGamesByScoringPeriod": {"48": [{"homeProTeamId": 10, "awayProTeamId": 21}]}},
            {"id": 15, "proGamesByScoringPeriod": {"48": [{"homeProTeamId": 26, "awayProTeamId": 15}]}}]
