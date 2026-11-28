'use strict';

const PDFDocument = require('pdfkit');
const { get, all } = require('../db/database');
const { getScorecard } = require('./live');
const { matchMvp } = require('./points');

function timestamp(seconds) {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function buildKeyMoments(matchId, baseSeconds = 120) {
  const events = all(
    `SELECT e.*, p.name AS player_name FROM match_events e
     LEFT JOIN players p ON p.id = e.player_id
     WHERE e.match_id = ? AND e.type IN ('wicket','four','six','milestone','team_milestone','result')
     ORDER BY e.id`,
    matchId
  );
  return events.map((event, index) => ({
    ...event,
    videoTime: timestamp(baseSeconds + index * 47),
    description:
      event.type === 'wicket'
        ? `${event.player_name || 'Batter'} out (${String(event.label).replace('WICKET: ', '')})`
        : event.label
  }));
}

function buildWagonWheel(matchId) {
  const balls = all(
    `SELECT b.*, p.name AS player_name FROM balls b
     JOIN players p ON p.id = b.batsman_id
     WHERE b.match_id = ? AND b.undone = 0 AND b.batter_runs > 0 ORDER BY b.sequence`,
    matchId
  );
  return balls.map((ball) => {
    const distances = { 1: 35, 2: 65, 3: 95, 4: 125, 6: 165 };
    return {
      player: ball.player_name,
      playerId: ball.batsman_id,
      runs: ball.batter_runs,
      angle: (ball.sequence * 47 + ball.over_number * 13) % 360,
      distance: distances[ball.batter_runs] || 20,
      over: ball.over_number
    };
  });
}

function buildOverGraph(matchId) {
  const balls = all('SELECT * FROM balls WHERE match_id = ? AND undone = 0 ORDER BY sequence', matchId);
  const innings = all('SELECT * FROM innings WHERE match_id = ? ORDER BY innings_no', matchId);
  return innings.map((inning) => {
    const inningBalls = balls.filter((ball) => ball.inning_id === inning.id);
    const overs = new Map();
    let cumulative = 0;
    for (const ball of inningBalls) {
      cumulative += ball.total_runs || 0;
      if (!overs.has(ball.over_number)) {
        overs.set(ball.over_number, { over: ball.over_number, runs: 0, wickets: 0, cumulative: 0 });
      }
      const row = overs.get(ball.over_number);
      row.runs += ball.total_runs || 0;
      row.wickets += ball.is_wicket ? 1 : 0;
      row.cumulative = cumulative;
    }
    return {
      inningsNo: inning.innings_no,
      battingTeam: inning.batting_team_id,
      points: [...overs.values()]
    };
  });
}

function buildPartnershipChart(scorecard) {
  return scorecard.innings.map((inning) => ({
    inningsNo: inning.inningsNo,
    partnerships: inning.partnerships.map((partnership, index) => ({
      label: `${partnership.batter1Name} & ${partnership.batter2Name}`,
      runs: partnership.runs,
      balls: partnership.balls,
      wicket: index + 1
    }))
  }));
}

function turningPoint(scorecard, events) {
  const wickets = events.filter((event) => event.type === 'wicket');
  const bestPartnership = scorecard.innings
    .flatMap((inning) => inning.partnerships.map((partnership) => ({ ...partnership, inningsNo: inning.inningsNo })))
    .sort((a, b) => b.runs - a.runs)[0];

  if (bestPartnership && bestPartnership.runs >= 40) {
    return {
      label: `${bestPartnership.batter1Name} & ${bestPartnership.batter2Name}`,
      detail: `${bestPartnership.runs} runs partnership off ${bestPartnership.balls} balls in innings ${bestPartnership.inningsNo}`
    };
  }
  const decisive = wickets[wickets.length - 1];
  if (decisive) {
    return { label: decisive.label, detail: `Late wicket at ${decisive.over_label || decisive.overLabel || 'the death'} overs` };
  }
  return { label: 'Steady chase', detail: 'No single decisive moment; controlled run chase throughout' };
}

function youtubeContent(report) {
  const { match, resultText, topPerformers } = report;
  const title = `${match.teamA.short_name} vs ${match.teamB.short_name} | ${resultText || 'Live Cricket Score'} | Cricket Live`;
  const description = [
    `${match.title} - ${resultText || 'live cricket highlights'}.`,
    '',
    `Top performer: ${topPerformers.batting[0] ? `${topPerformers.batting[0].name} (${topPerformers.batting[0].runs} runs)` : 'TBD'}`,
    `Best bowling: ${topPerformers.bowling[0] ? `${topPerformers.bowling[0].name} (${topPerformers.bowling[0].wickets} wickets)` : 'TBD'}`,
    '',
    'Scorecard and full report:',
    `${process.env.APP_URL || 'http://localhost:3000'}/overlay/summary?match=${match.id}`,
    '',
    'Key moments:',
    ...report.keyMoments.map((moment) => `${moment.videoTime} ${moment.description}`),
    '',
    'Powered by Cricket Live Overlay System. No paid services required.'
  ].join('\n');
  return { title, description, timestamps: report.keyMoments.map((m) => ({ time: m.videoTime, label: m.description })) };
}

function generateReport(matchId) {
  const match = get('SELECT * FROM matches WHERE id = ?', matchId);
  if (!match) return null;
  const scorecard = getScorecard(matchId);
  const mvp = matchMvp(matchId);
  const first = scorecard.innings.find((i) => i.inningsNo === 1) || scorecard.innings[0];
  const second = scorecard.innings.find((i) => i.inningsNo === 2) || scorecard.innings[1];
  const topPerformers = {
    batting: first
      ? [...first.batters, ...(second ? second.batters : [])].sort((a, b) => b.runs - a.runs).slice(0, 5)
      : [],
    bowling: first
      ? [...first.bowlers, ...(second ? second.bowlers : [])].sort((a, b) => b.wickets - a.wickets).slice(0, 5)
      : []
  };
  const report = {
    match: scorecard.match,
    resultText: match.result_text || 'Match in progress',
    motm: mvp[0]
      ? { player: mvp[0], points: mvp[0].total, breakdown: mvp[0].breakdown }
      : null,
    mvpTable: mvp.slice(0, 10),
    scorecard,
    topPerformers,
    turningPoint: turningPoint(scorecard, scorecard.events),
    overGraph: buildOverGraph(matchId),
    wagonWheel: buildWagonWheel(matchId),
    partnershipChart: buildPartnershipChart(scorecard),
    keyMoments: buildKeyMoments(matchId),
    generatedAt: new Date().toISOString()
  };
  report.youtube = youtubeContent(report);
  return report;
}

function renderReportPdfBuffer(report) {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ size: 'A4', margin: 42 });
      const chunks = [];
      doc.on('data', (chunk) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      doc.fontSize(20).text(report.match.title, { align: 'center' });
      doc.moveDown(0.4);
      doc.fontSize(12).fillColor('#555555').text(report.match.venue || '', { align: 'center' });
      doc.moveDown(1);
      doc.fillColor('#111111').fontSize(16).text(report.resultText, { align: 'center' });
      doc.moveDown(1);

      doc.fontSize(13).text('Scorecard');
      doc.moveDown(0.4);
      for (const inning of report.scorecard.innings) {
        doc
          .fontSize(11)
          .text(
            `Innings ${inning.inningsNo} - ${inning.battingTeam ? inning.battingTeam.name : ''}: ${inning.runs}/${inning.wickets} (${inning.overs})`
          );
        doc.fontSize(9).text(
          `Batting: ${inning.batters.map((b) => `${b.name} ${b.runs}(${b.ballsFaced})`).join(', ') || 'No data'}`
        );
        doc.text(
          `Bowling: ${inning.bowlers.map((b) => `${b.name} ${b.wickets}/${b.runs} (${b.overs})`).join(', ') || 'No data'}`
        );
        doc.moveDown(0.7);
      }

      doc.fontSize(13).text('Top performers');
      doc.moveDown(0.3);
      doc.fontSize(10);
      doc.text(`Batting: ${report.topPerformers.batting.map((p) => `${p.name} ${p.runs}`).join(', ') || '-'}`);
      doc.text(`Bowling: ${report.topPerformers.bowling.map((p) => `${p.name} ${p.wickets}`).join(', ') || '-'}`);
      if (report.motm) {
        doc.moveDown(0.4);
        doc.fontSize(12).text(`Man of the Match: ${report.motm.player.name} (${report.motm.points} points)`);
      }
      doc.moveDown(0.8);

      doc.fontSize(13).text('Turning point');
      doc.fontSize(10).text(`${report.turningPoint.label} - ${report.turningPoint.detail}`);
      doc.moveDown(0.8);

      doc.fontSize(13).text('Over-by-over');
      doc.fontSize(9);
      for (const inning of report.overGraph) {
        doc.text(
          `Innings ${inning.inningsNo}: ${inning.points.map((p) => `${p.over}:${p.runs}`).join('  ')}`
        );
      }
      doc.moveDown(0.8);

      doc.fontSize(13).text('Key moments');
      doc.fontSize(9);
      for (const moment of report.keyMoments.slice(0, 40)) {
        doc.text(`${moment.videoTime}  ${moment.description}`);
      }
      doc.moveDown(0.8);
      doc.fontSize(9).fillColor('#777777').text(`Generated ${report.generatedAt}`);
      doc.end();
    } catch (error) {
      reject(error);
    }
  });
}

function renderShareSvg(report) {
  const escape = (text) =>
    String(text || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  const teamA = report.match.teamA;
  const teamB = report.match.teamB;
  const firstName = escape(teamA && teamA.short_name);
  const secondName = escape(teamB && teamB.short_name);
  const innings = report.scorecard.innings;
  const firstScore = innings[0] ? `${innings[0].runs}/${innings[0].wickets} (${innings[0].overs})` : '0/0';
  const secondScore = innings[1] ? `${innings[1].runs}/${innings[1].wickets} (${innings[1].overs})` : '-';

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#0f172a"/><stop offset="1" stop-color="#4c1d95"/>
    </linearGradient>
  </defs>
  <rect width="1200" height="630" fill="url(#bg)"/>
  <text x="600" y="90" text-anchor="middle" fill="#a5b4fc" font-family="Arial" font-size="28">${escape(report.match.title)}</text>
  <text x="330" y="250" text-anchor="middle" fill="#ffffff" font-family="Arial" font-size="72" font-weight="bold">${firstName}</text>
  <text x="600" y="250" text-anchor="middle" fill="#fbbf24" font-family="Arial" font-size="52">vs</text>
  <text x="880" y="250" text-anchor="middle" fill="#ffffff" font-family="Arial" font-size="72" font-weight="bold">${secondName}</text>
  <text x="330" y="330" text-anchor="middle" fill="#e2e8f0" font-family="Arial" font-size="42">${firstScore}</text>
  <text x="880" y="330" text-anchor="middle" fill="#e2e8f0" font-family="Arial" font-size="42">${secondScore}</text>
  <rect x="150" y="390" width="900" height="2" fill="#64748b"/>
  <text x="600" y="455" text-anchor="middle" fill="#22d3ee" font-family="Arial" font-size="38" font-weight="bold">${escape(report.resultText)}</text>
  <text x="600" y="520" text-anchor="middle" fill="#e2e8f0" font-family="Arial" font-size="26">MOTM: ${report.motm ? escape(report.motm.player.name) : 'TBD'}</text>
  <text x="600" y="575" text-anchor="middle" fill="#94a3b8" font-family="Arial" font-size="20">Cricket Live Overlay System - match report</text>
</svg>`;
}

module.exports = {
  generateReport,
  renderReportPdfBuffer,
  renderShareSvg,
  buildKeyMoments,
  youtubeContent
};
