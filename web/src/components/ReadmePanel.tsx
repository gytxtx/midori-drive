import { Box, Paper, Typography } from '@mui/material';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { useMemo } from 'react';

export default function ReadmePanel({ content, title }: { content: string; title: string }) {
  const html = useMemo(() => {
    const rendered = marked.parse(content, { async: false }) as string;
    return DOMPurify.sanitize(rendered, { USE_PROFILES: { html: true } });
  }, [content]);

  return (
    <Paper
      variant="outlined"
      sx={{
        mt: 3,
        p: { xs: 2, sm: 3 },
        borderRadius: 4,
        borderColor: 'divider',
        bgcolor: 'var(--md-sys-color-surface-container-low)',
      }}
    >
      <Typography variant="overline" color="text.secondary" sx={{ letterSpacing: 1 }}>
        {title}
      </Typography>
      <Box className="md-body" sx={{ mt: 1 }} dangerouslySetInnerHTML={{ __html: html }} />
    </Paper>
  );
}
