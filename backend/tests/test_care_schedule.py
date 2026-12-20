"""Seasons, "soil still moist", the fertilizing schedule, and what the AI description fills in."""
from datetime import date, datetime
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from app.core.config import settings
from app.models import Plant
from app.services import care_schedule, notifications
from app.services.care_schedule import Season
from app.utils.watering_hint import split_days_marker, split_yes_no_marker

WINTER = Season(today=date(2026, 12, 10), winter=True)
SUMMER = Season(today=date(2026, 6, 10), winter=False)


def _plant(**fields):
    base = dict(id=1, name="Fern", watering_interval_days=4)
    return Plant(**{**base, **fields})


class TestSeason:
    def test_winter_wraps_around_the_new_year(self):
        assert care_schedule.is_winter(date(2026, 12, 1))
        assert care_schedule.is_winter(date(2027, 2, 28))
        assert not care_schedule.is_winter(date(2027, 3, 1))
        assert not care_schedule.is_winter(date(2026, 10, 31))

    def test_southern_hemisphere(self):
        assert care_schedule.is_winter(date(2026, 7, 1), (5, 8))
        assert not care_schedule.is_winter(date(2026, 12, 1), (5, 8))

    def test_bad_settings_fall_back_to_the_default(self):
        with patch("app.services.app_settings.get_setting", side_effect=[13, 2]):
            assert care_schedule.winter_months(MagicMock()) == (11, 2)
        with patch("app.services.app_settings.get_setting", side_effect=RuntimeError("db down")):
            assert care_schedule.winter_months(MagicMock()) == (11, 2)


class TestWatering:
    def test_winter_interval_only_in_winter(self):
        plant = _plant(winter_watering_interval_days=10)
        assert care_schedule.watering_interval(plant, winter=True) == 10
        assert care_schedule.watering_interval(plant, winter=False) == 4
        assert care_schedule.watering_interval(_plant(), winter=True) == 4

    def test_winter_interval_moves_the_due_day(self):
        watered = datetime(2026, 12, 4, 10, 0)  # six days before WINTER.today
        plant = _plant(winter_watering_interval_days=10)
        assert care_schedule.plant_watering_due(plant, watered, WINTER) == (4, False)
        assert care_schedule.plant_watering_due(_plant(), watered, WINTER) == (-2, True)

    def test_still_moist_postpones_until_the_day(self):
        watered = datetime(2026, 6, 1, 10, 0)
        plant = _plant(watering_snoozed_until=date(2026, 6, 11))
        assert care_schedule.plant_watering_due(plant, watered, SUMMER) == (1, False)
        # The snooze day has come: due again
        today = Season(today=date(2026, 6, 11), winter=False)
        assert care_schedule.plant_watering_due(plant, watered, today)[1] is True


class TestFertilizing:
    def test_due_after_the_interval(self):
        plant = _plant(fertilizing_interval_days=14)
        assert care_schedule.plant_fertilizing_due(plant, None, SUMMER) == (0, True, False)
        assert care_schedule.plant_fertilizing_due(plant, datetime(2026, 6, 1, 9), SUMMER) == (5, False, False)

    def test_paused_in_winter_unless_all_year(self):
        assert care_schedule.plant_fertilizing_due(_plant(fertilizing_interval_days=14), None, WINTER) == \
            (None, False, True)
        all_year = _plant(fertilizing_interval_days=14, fertilize_in_winter=True)
        assert care_schedule.plant_fertilizing_due(all_year, None, WINTER) == (0, True, False)

    def test_no_schedule(self):
        assert care_schedule.plant_fertilizing_due(_plant(), None, SUMMER) == (None, False, False)


class TestSnoozeEndpoint:
    def test_snooze_and_clear(self, client, mock_db):
        plant = _plant()
        plant.tags, plant.images, plant.waterings, plant.fertilizings = [], [], [], []
        plant.care_advice, plant.notes = [], []
        mock_db.query.return_value.filter.return_value.first.return_value = plant
        with patch.object(care_schedule, "local_today", return_value=date(2026, 6, 10)):
            assert client.post("/api/plants/1/snooze", json={"days": 2}).status_code == 200
            assert plant.watering_snoozed_until == date(2026, 6, 12)
            client.post("/api/plants/1/snooze", json={"days": 0})
            assert plant.watering_snoozed_until is None
        assert client.post("/api/plants/1/snooze", json={"days": 30}).status_code == 422

    def test_watering_clears_the_snooze(self, client, mock_db):
        plant = _plant(watering_snoozed_until=date(2030, 1, 1))
        mock_db.query.return_value.filter.return_value.first.return_value = plant
        mock_db.refresh.side_effect = lambda w: setattr(w, "id", 5)
        client.post("/api/plants/1/watering", json={})
        assert plant.watering_snoozed_until is None


class TestDigest:
    def test_names_the_plants_due_for_fertilizer(self):
        due = [(SimpleNamespace(id=1, name="Fern", watering_amount=None), 0)]
        fertilize = [SimpleNamespace(name="Fern"), SimpleNamespace(name="Ivy")]
        with patch.object(settings, "DOMAIN", ""):
            title, body = notifications.watering_digest_text(due, "en", fertilize)
        assert title == "1 plant needs water"
        assert body == "• Fern (today)\n\nFertilizer due: Fern, Ivy"

    def test_fertilizer_alone_has_its_own_title(self):
        with patch.object(settings, "DOMAIN", "https://plants.example"):
            title, body = notifications.watering_digest_text([], "de", [SimpleNamespace(name="Farn")])
        assert title == "1 Pflanze braucht Dünger"
        # no link to the needs-water list when nothing needs water
        assert body == "Dünger fällig: Farn"


class TestMarkers:
    TEXT = ("A fern.\nWINTER_INTERVAL_DAYS: 12\n**FERTILIZING INTERVAL DAYS: 21**\n"
            "TOXIC_TO_PETS: no\nTOXIC_TO_PEOPLE = yes")

    def test_days_and_yes_no(self):
        text, winter = split_days_marker(self.TEXT, "WINTER_INTERVAL_DAYS")
        text, fertilizing = split_days_marker(text, "FERTILIZING_INTERVAL_DAYS")
        text, pets = split_yes_no_marker(text, "TOXIC_TO_PETS")
        text, people = split_yes_no_marker(text, "TOXIC_TO_PEOPLE")
        assert (winter, fertilizing, pets, people) == (12, 21, False, True)
        assert text == "A fern."

    def test_out_of_range_and_unclear_answers_are_dropped(self):
        assert split_days_marker("WINTER_INTERVAL_DAYS: 400", "WINTER_INTERVAL_DAYS", 1, 120) == ("", None)
        assert split_yes_no_marker("TOXIC_TO_PETS: maybe", "TOXIC_TO_PETS") == ("", None)
        assert split_yes_no_marker("No marker here", "TOXIC_TO_PETS") == ("No marker here", None)


class TestDescriptionFillsEmptyFields:
    def test_only_empty_fields_are_filled(self, client, mock_db):
        plant = _plant(species="Nephrolepis exaltata", fertilizing_interval_days=30)
        mock_db.query.return_value.filter.return_value.first.return_value = plant
        generated = ("A fern.\nWATERING_INTERVAL_DAYS: 5\nWATERING_AMOUNT: plenty\nWINTER_INTERVAL_DAYS: 9\n"
                     "FERTILIZING_INTERVAL_DAYS: 14\nTOXIC_TO_PETS: no\nTOXIC_TO_PEOPLE: no")
        llm = MagicMock()
        llm.generate_species_description.return_value = generated
        with patch("app.api.routes.plants.LLMClient", return_value=llm), \
             patch("app.core.features.settings") as feature_settings:
            feature_settings.llm_available = True
            feature_settings.AI_ENABLED = True
            response = client.post("/api/plants/1/generate_description")
        assert response.status_code == 200, response.text
        assert plant.description == "A fern."
        assert plant.winter_watering_interval_days == 9
        assert plant.fertilizing_interval_days == 30  # set by hand: stays
        assert plant.toxic_to_pets is False and plant.toxic_to_people is False
        assert response.json()["filled"] == {
            "winter_watering_interval_days": 9, "toxic_to_pets": False, "toxic_to_people": False}


class TestMcp:
    def _ctx(self):
        from app.services.mcp_tools import ToolContext

        return ToolContext(db=MagicMock(), user=None, scopes={"pflanzn:read", "pflanzn:write"})

    def test_postpone_watering(self):
        from app.services import mcp_tools

        plant = _plant()
        with patch.object(mcp_tools, "_get_plants", return_value=[plant]), \
             patch.object(care_schedule, "local_today", return_value=date(2026, 6, 10)):
            result = mcp_tools.postpone_watering(self._ctx(), {"plant_ids": [1], "days": 3})
        assert result == {"postponed": [{"id": 1, "name": "Fern"}], "until": "2026-06-13"}
        assert plant.watering_snoozed_until == date(2026, 6, 13)

    def test_schedule_fields(self):
        from app.services.mcp_tools import _schedule_fields

        plant = _plant(winter_watering_interval_days=10, fertilizing_interval_days=14)
        fields = _schedule_fields(plant, datetime(2026, 12, 4, 10), None, WINTER)
        assert fields["season"] == "winter"
        assert fields["watering_interval_now"] == 10
        assert (fields["days_until_watering_due"], fields["needs_water"]) == (4, False)
        assert fields["fertilizing_paused_for_winter"] is True and fields["needs_fertilizer"] is False
