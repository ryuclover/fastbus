import assert from "node:assert/strict";
import test from "node:test";
import {
  pickStation,
  ticketsToResults,
} from "../src/lib/scrapers/passaromarron/client";
import {
  parseWhiteLabelDepartures,
  whiteLabelResults,
} from "../src/lib/scrapers/whitelabel/clickbus-whitelabel";

test("Pássaro Marron: prefere o grupo (TODOS) e usa o horário local das saídas", () => {
  const stations = [
    {
      city: "SAO PAULO, Rodoviaria Tiete",
      state: "SP",
      station: "SAO PAULO, Rodoviaria Tiete - SP",
    },
    { city: "SAO PAULO", state: "SP", station: "SAO PAULO (TODOS) - SP" },
  ];
  assert.equal(
    pickStation(stations, "São Paulo", "SP"),
    "SAO PAULO (TODOS) - SP",
  );
  assert.equal(pickStation(stations, "São Paulo", "RJ"), null);
  const [trip] = ticketsToResults(
    [
      {
        departure: { iso: "2026-12-14T06:30:00.000Z" },
        arrival: { iso: "2026-12-14T11:20:00.000Z" },
        company: "PASSARO MARRON",
        value: 131.75,
        remainingSeats: 41,
        class: "LITORANEO",
        timeOfTravel: "04:50",
      },
      { departure: { iso: "2026-12-14T07:00:00.000Z" }, value: Number.NaN },
    ],
    "Sao Paulo",
    "SP",
    "Ubatuba",
    "SP",
    "2026-12-14",
    "https://www.passaromarron.com.br/",
  );
  assert.equal(trip.horario, "06:30");
  assert.equal(trip.chegada, "11:20");
  assert.equal(trip.valorNumerico, 131.75);
  assert.equal(trip.duracao, "4h 50min");
});

test("marca branca da ClickBus: lê as saídas e separa rota inexistente de dia sem viagens", () => {
  const page = (pageData: unknown) =>
    `<html><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { pageData } } })}</script></html>`;
  assert.equal(parseWhiteLabelDepartures("<html></html>"), null);
  assert.equal(parseWhiteLabelDepartures(page({})), "none");
  assert.deepEqual(
    parseWhiteLabelDepartures(page({ trips: { departures: [] } })),
    [],
  );
  const departures = parseWhiteLabelDepartures(
    page({
      trips: {
        departures: [
          {
            price: 102.21,
            availableSeats: 42,
            departure: { schedule: { date: "2026-12-14", time: "23:15:00" } },
            arrival: { schedule: { date: "2026-12-15", time: "05:05:00" } },
            serviceClass: { name: "Executivo" },
            travelCompany: { name: "Andorinha" },
          },
          { price: 50 },
        ],
      },
    }),
  );
  assert.ok(Array.isArray(departures));
  const items = whiteLabelResults(
    departures,
    {
      provider: "Andorinha",
      name: "Andorinha",
      host: "andorinha.clickbus.com.br",
    },
    "Curitiba",
    "PR",
    "Sao Paulo",
    "SP",
    "2026-12-14",
    "https://andorinha.clickbus.com.br/",
  );
  assert.equal(items.length, 1);
  assert.equal(items[0].horario, "23:15");
  assert.equal(items[0].arrivalDate, "2026-12-15");
  assert.equal(items[0].classe, "Executivo");
});

test("Mobifácil: nomes de empresa com entidades HTML viram texto normal", async () => {
  const { decodificarEntidades } =
    await import("../src/lib/scrapers/mobifacil/client");
  assert.equal(
    decodificarEntidades("Via&ccedil;&atilde;o &Aacute;guia Branca S.A."),
    "Viação Águia Branca S.A.",
  );
});
