import { Box, Paper, Stack, Typography } from '@mui/material';
import DescriptionOutlinedIcon from '@mui/icons-material/DescriptionOutlined';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { useMemo } from 'react';

/** Directory README.md card rendered below file listings. */
export default function ReadmePanel({ content, title }: { content: string; title: string }) {
  const html = useMemo(() => {
    const rendered = marked.parse(content, { async: false }) as string;
    return DOMPurify.sanitize(rendered, { USE_PROFILES: { html: true } });
  }, [content]);

  return (
    <Paper
      sx={{
        mt: 3,
        p: { xs: 2, sm: 3 },
        borderRadius: '24px',
        bgcolor: 'var(--md-sys-color-surface-container)',
        border: '1px solid var(--md-sys-color-outline-variant)',
      }}
    >
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.5 }}>
        <DescriptionOutlinedIcon fontSize="small" color="primary" />
        <Typography component="h2" variant="subtitle1" sx={{ fontWeight: 600 }}>
          {title}
        </Typography>
      </Stack>
      <Box className="md-body" dangerouslySetInnerHTML={{ __html: html }} />
    </Paper>
  );
}
