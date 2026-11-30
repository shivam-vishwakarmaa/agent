// Public employer boards. JOB_BOARDS accepts a comma-separated list of Greenhouse board tokens.
const defaultBoards = ['razorpaysoftwareprivatelimited', 'stripe', 'databricks', 'cloudflare'];

function descriptionText(html = '') {
  return html.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'").replace(/\s+/g, ' ').trim();
}

async function discoverOpenings(fetcher = fetch, boards = (process.env.JOB_BOARDS || defaultBoards.join(',')).split(',')) {
  const sources = [...new Set(boards.map(s => s.trim()).filter(s => /^[\w-]+$/.test(s)))];
  const responses = await Promise.allSettled(sources.map(async company => {
    const response = await fetcher(`https://boards-api.greenhouse.io/v1/boards/${company}/jobs?content=true`, { signal: AbortSignal.timeout(12000) });
    if (!response.ok) throw new Error(String(response.status));
    const { jobs } = await response.json();
    return jobs.filter(j => j.internal_job_id !== null && /^https?:\/\//i.test(j.absolute_url) && j.title &&
      !(Date.parse(j.application_deadline) < Date.now())).map(j => ({
      company: company === 'razorpaysoftwareprivatelimited' ? 'Razorpay' : company, title: j.title, url: j.absolute_url, location: j.location?.name || '',
      description: descriptionText(j.content)
    }));
  }));
  const failedSources = sources.filter((_, i) => responses[i].status === 'rejected');
  if (!sources.length || failedSources.length === sources.length) throw new Error('No job boards could be read. Check your internet connection and configured boards.');
  const postings = responses.flatMap(r => r.status === 'fulfilled' ? r.value : []);
  return { postings: [...new Map(postings.map(j => [j.url, j])).values()], failedSources, sources };
}
module.exports = { discoverOpenings };
